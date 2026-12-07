import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import vm from 'vm';
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { assertSafeUrl, DownloadError } from '../nofo/acquire/download.js';
import { detectType } from '../nofo/acquire/sniff.js';
import { deriveArithmetic } from '../nofo/assessment/arithmetic.js';
import { applyAnswers } from '../nofo/assessment/assess.js';
import { evaluateCheck } from '../nofo/assessment/checks.js';
import { extractFacts } from '../nofo/assessment/facts.js';
import { interpretBatch } from '../nofo/assessment/interpret.js';
import { pickStage } from '../nofo/assessment/questions.js';
import { AssessInputSchema, FACT_KEYS, ProjectFactsSchema, type Finding, type ProjectFacts } from '../nofo/assessment/schemas.js';
import { validateStages } from '../nofo/assessment/stages.js';
import { verifySource, type VerifiableDocument } from '../nofo/citations.js';
import { primaryPlans } from '../nofo/discovery/filters.js';
import { verifyWire } from '../nofo/discovery/profile.js';
import { checkExplanation } from '../nofo/discovery/explain.js';
import { DiscoverInputSchema, ProjectProfileSchema, type ProjectProfile } from '../nofo/discovery/schemas.js';
import { guidedQuestions } from '../nofo/discovery/service.js';
import { checkSupportedByQuotes } from '../nofo/extraction/check-values.js';
import { makeBatches } from '../nofo/extraction/chunker.js';
import { CheckSchema, RequirementSchema, WireEnvelopeSchema, WireRequirementSchema, type Requirement, type RequirementsFile } from '../nofo/extraction/schemas.js';
import { matchKey } from '../nofo/ingest/normalize.js';
import { familyKey, scoreCandidate } from '../nofo/discovery/rank.js';
import { PrepareManager, type PrepareState } from '../nofo/prepare/manager.js';
import { RecentOpportunities } from '../nofo/prepare/recent.js';
import type { RunStep, StepResult } from '../nofo/prepare/runner.js';
import type { LlmFn } from '../nofo/llm.js';
import { inspectReplyText, replyMaterial } from '../nofo/reply-check.js';
import { CoverageSchema, ManifestDocumentSchema, NormalizedDocumentSchema, type NormalizedDocument } from '../nofo/schemas.js';
import { parseSearchResponse, type SearchCandidate } from '../nofo/simpler/search.js';
import type { PackageStore } from '../nofo/store.js';

/**
 * The learner pages (public/learn/) are hand-written HTML. These tests are what keeps them honest:
 *  - every code snippet that says where it comes from must still be found, in order, in that real file (and inside the
 *    printed line range), so a change to the code breaks the build until the lesson is updated;
 *  - every example of data that says it is checked is run through the real Zod schema or function;
 *  - links, anchors, glossary terms and pop-up data resolve; every page keeps its Content-Security-Policy and has no
 *    inline script, style or event handler.
 */

const ROOT = process.cwd();
const LEARN_DIR = join(ROOT, 'public/learn');

function loadScript(file: string): Record<string, any> {
  const sandbox: Record<string, any> = {};
  sandbox.window = sandbox;
  vm.runInNewContext(readFileSync(join(ROOT, file), 'utf-8'), sandbox);
  return sandbox;
}

const util = loadScript('public/learn/learn-util.js').LearnUtil as {
  parseMarkers(text: string): { lines: Array<{ text: string; note: number | null }>; notes: number[] };
  parseSourceSpec(spec: string): { path: string; start: number | null; end: number | null } | null;
  checkSnippet(lines: string[], file: string[], range?: { start: number; end: number } | null): { ok: boolean; reason?: string; first?: number; last?: number };
  languageLabel(lang: string): string | null;
};
const pageList = loadScript('public/learn/learn-pages.js').LearnPages as {
  pages: Array<{ id: string; file: string; title: string; summary: string; minutes: number }>;
  soon: Array<{ title: string; summary: string }>;
};
interface Term { id: string; term: string; short: string; body: string[]; example?: { lang: string; code: string }; see?: string[]; learn?: Array<{ href: string; text: string }> }
const glossary = loadScript('public/learn/glossary-data.js').LearnGlossary.terms as Term[];
interface Block { label: string; lang: string; code: string; notes?: string[]; illustrative?: boolean; schema?: string; source?: string; messages?: string[]; expectRejected?: string }
interface Entry { title: string; kicker: string; intro: string[]; blocks: Block[]; table?: Array<{ name: string; type: string; who: string; check: string }>; links?: Array<{ href: string; text: string }> }
const shapes = loadScript('public/learn/learn-shapes.js').LearnShapes.entries as Record<string, Entry>;
const discoverUtil = loadScript('public/js/discover-util.js').DiscoverUtil as { applyProgress(steps: unknown[], event: unknown): unknown[] };

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'";

const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf-8');
const pageFiles = readdirSync(LEARN_DIR).filter((f) => f.endsWith('.html')).sort();
const pages = pageList.pages.map((p) => ({ ...p, $: cheerio.load(read(`public/learn/${p.file}`)) }));
const glossaryIds = new Set(glossary.map((t) => t.id));

/** The element ids a page has, including the ones its script adds (the glossary builds one entry per term). */
function anchorsOf(file: string): Set<string> {
  const page = pages.find((p) => p.file === file);
  const ids = new Set<string>();
  page?.$('[id]').each((_, el) => { ids.add(page.$(el).attr('id') as string); });
  if (file === 'glossary.html') glossaryIds.forEach((id) => ids.add(id));
  return ids;
}

/** Whether a link that starts with "/" points at something that exists (static file, a learn page with its anchor, or a docs page). */
function resolves(href: string): string | null {
  const [pathAndQuery, hash] = href.split('#');
  const path = pathAndQuery.split('?')[0];
  if (path === '/' || path === '/docs') return null;
  if (path.startsWith('/docs/')) {
    const name = decodeURIComponent(path.slice('/docs/'.length));
    return existsSync(join(ROOT, 'docs', `${name}.md`)) || existsSync(join(ROOT, `${name}.md`)) ? null : `no docs page ${name}`;
  }
  if (path === '/learn/' || path === '/learn') {
    return hash && !anchorsOf('index.html').has(hash) ? `no #${hash} on the start page` : null;
  }
  if (path.startsWith('/learn/')) {
    const file = path.slice('/learn/'.length);
    if (!pageList.pages.some((p) => p.file === file)) return `no lesson ${file}`;
    return hash && !anchorsOf(file).has(hash) ? `no #${hash} in ${file}` : null;
  }
  return existsSync(join(ROOT, 'public', path)) ? null : `no file public${path}`;
}

const realSource = (spec: string): { ok: true; path: string; lines: string[]; range: { start: number; end: number } | null } | { ok: false; reason: string } => {
  const parsed = util.parseSourceSpec(spec);
  if (!parsed) return { ok: false, reason: `"${spec}" is not a plain relative path` };
  const full = join(ROOT, parsed.path);
  if (!existsSync(full)) return { ok: false, reason: `${parsed.path} does not exist` };
  return { ok: true, path: parsed.path, lines: readFileSync(full, 'utf-8').split(/\r?\n/), range: parsed.start ? { start: parsed.start, end: parsed.end as number } : null };
};

function snippetProblem(code: string, spec: string): string | null {
  const source = realSource(spec);
  if (!source.ok) return source.reason;
  const result = util.checkSnippet(util.parseMarkers(code).lines.map((l) => l.text), source.lines, source.range);
  return result.ok ? null : `${spec}: ${result.reason}`;
}

describe('the lesson list', () => {
  it('lists every page file, once, and nothing that is missing', () => {
    expect(pageList.pages.map((p) => p.file).sort()).toEqual(pageFiles);
    expect(new Set(pageList.pages.map((p) => p.id)).size).toBe(pageList.pages.length);
    expect(pageList.pages[0].id).toBe('index');
  });

  it('gives every page an id that matches its <body data-page>, a title, a summary and a reading time', () => {
    for (const p of pages) {
      expect(p.$('body').attr('data-page'), p.file).toBe(p.id);
      expect(p.title.length, p.file).toBeGreaterThan(2);
      expect(p.summary.length, p.file).toBeGreaterThan(20);
      expect(p.minutes, p.file).toBeGreaterThan(0);
      expect(p.$('title').text(), p.file).toContain('Learn how GrantFlow works');
    }
  });
});

describe('every page', () => {
  it('has the Content-Security-Policy, and no inline script, style or event handler, and no outside request', () => {
    for (const p of pages) {
      const $ = p.$;
      expect($('meta[http-equiv="Content-Security-Policy"]').attr('content'), p.file).toBe(CSP);
      $('script').each((_, el) => {
        const src = $(el).attr('src') ?? '';
        expect(src.startsWith('/'), `${p.file}: script needs a local src, found "${src}"`).toBe(true);
        expect($(el).html()?.trim(), `${p.file}: inline script`).toBe('');
      });
      expect($('style').length, `${p.file}: <style>`).toBe(0);
      $('*').each((_, el) => {
        const attrs = (el as { attribs?: Record<string, string> }).attribs ?? {};
        for (const [name, value] of Object.entries(attrs)) {
          expect(name === 'style' || /^on/i.test(name), `${p.file}: <${(el as { name: string }).name}> has ${name}`).toBe(false);
          if (['src', 'href', 'action'].includes(name)) expect(/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//'), `${p.file}: outside address ${value}`).toBe(false);
        }
      });
      $('link[rel="stylesheet"]').each((_, el) => { expect(($(el).attr('href') ?? '').startsWith('/'), p.file).toBe(true); });
    }
  });

  it('loads the shared scripts in the order they need, and the main element the script fills', () => {
    const order = ['/vendor/highlightjs/highlight.min.js', '/learn/learn-util.js', '/learn/learn-pages.js', '/learn/glossary-data.js', '/learn/learn-shapes.js', '/learn/learn.js'];
    for (const p of pages) {
      const srcs = p.$('script').map((_, el) => p.$(el).attr('src')).get() as string[];
      expect(srcs.filter((s) => order.includes(s)), p.file).toEqual(order);
      for (const src of srcs) expect(existsSync(join(ROOT, 'public', src)), `${p.file}: ${src}`).toBe(true);
      expect(p.$('#content').length, p.file).toBe(1);
      expect(p.$('#learnHeader').length, p.file).toBe(1);
      expect(p.$('#learnSidebar').length, p.file).toBe(1);
      expect(p.$('h1').length, `${p.file}: exactly one h1`).toBe(1);
    }
  });

  it('has unique element ids', () => {
    for (const p of pages) {
      const seen = new Set<string>();
      p.$('[id]').each((_, el) => {
        const id = p.$(el).attr('id') as string;
        expect(seen.has(id), `${p.file}: duplicate id ${id}`).toBe(false);
        seen.add(id);
      });
    }
  });

  it('has links and anchors that go somewhere', () => {
    for (const p of pages) {
      p.$('a[href]').each((_, el) => {
        const href = p.$(el).attr('href') as string;
        if (href.startsWith('#')) expect(anchorsOf(p.file).has(href.slice(1)), `${p.file}: ${href}`).toBe(true);
        else expect(resolves(href), `${p.file}: ${href}`).toBeNull();
      });
    }
  });

  it('only uses glossary terms and data pop-ups that exist', () => {
    for (const p of pages) {
      p.$('[data-term]').each((_, el) => {
        expect(glossaryIds.has(p.$(el).attr('data-term') as string), `${p.file}: term ${p.$(el).attr('data-term')}`).toBe(true);
        expect(el.tagName, `${p.file}: a term must be a button`).toBe('button');
      });
      p.$('[data-hop], [data-shape]').each((_, el) => {
        const id = (p.$(el).attr('data-hop') ?? p.$(el).attr('data-shape')) as string;
        expect(shapes[id], `${p.file}: data pop-up ${id}`).toBeDefined();
        expect(el.tagName, `${p.file}: a pop-up trigger must be a button`).toBe('button');
      });
    }
  });

  it('gives every code block a known language and says where it comes from, or says it is illustrative', () => {
    for (const p of pages) {
      p.$('pre').each((_, el) => {
        const pre = p.$(el);
        expect(pre.hasClass('code'), `${p.file}: every <pre> must be <pre class="code">`).toBe(true);
        expect(util.languageLabel(pre.attr('data-lang') ?? ''), `${p.file}: unknown language ${pre.attr('data-lang')}`).not.toBeNull();
        const kinds = ['data-source', 'data-illustrative', 'data-schema'].filter((a) => pre.attr(a) !== undefined);
        expect(kinds.length, `${p.file}: code needs data-source, data-illustrative or data-schema: ${pre.text().slice(0, 40)}`).toBeGreaterThan(0);
      });
    }
  });

  it('has a note for every numbered circle in a code block, and no note without one', () => {
    for (const p of pages) {
      p.$('pre.code').each((_, el) => {
        const pre = p.$(el);
        const marked = util.parseMarkers(pre.text()).notes;
        const next = pre.next();
        const notes = next.is('ol.code-notes') ? next.children('li').length : 0;
        const label = `${p.file}: ${pre.text().slice(0, 50).replace(/\n/g, ' ')}`;
        expect([...marked].sort((a, b) => a - b), label).toEqual(Array.from({ length: notes }, (_, i) => i + 1));
      });
      p.$('ol.code-notes').each((_, el) => {
        expect(p.$(el).prev().is('pre.code'), `${p.file}: a notes list must follow its code block`).toBe(true);
      });
    }
  });

  it('quotes real code: every snippet with data-source is found, in order, in that file and inside its line range', () => {
    let checked = 0;
    for (const p of pages) {
      p.$('pre.code[data-source]').each((_, el) => {
        const pre = p.$(el);
        const problem = snippetProblem(pre.text(), pre.attr('data-source') as string);
        expect(problem, `${p.file}: ${pre.attr('data-source')}`).toBeNull();
        checked++;
      });
    }
    expect(checked).toBeGreaterThan(15);
  });
});

describe('the glossary', () => {
  it('has unique ids, a definition for every term, and links that resolve', () => {
    expect(glossaryIds.size).toBe(glossary.length);
    for (const t of glossary) {
      expect(t.id, t.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(t.term.length, t.id).toBeGreaterThan(1);
      expect(t.short.length, t.id).toBeGreaterThan(20);
      expect(t.body.length, t.id).toBeGreaterThan(0);
      for (const other of t.see ?? []) expect(glossaryIds.has(other), `${t.id} -> ${other}`).toBe(true);
      for (const link of t.learn ?? []) expect(resolves(link.href), `${t.id}: ${link.href}`).toBeNull();
      if (t.example) expect(util.languageLabel(t.example.lang), t.id).not.toBeNull();
      // The text is shown with textContent, so a formatting tag written here would appear literally.
      expect([t.term, t.short, ...t.body].join(' '), `${t.id}: text only, no formatting tags`).not.toMatch(/<\/?(b|i|em|strong|code|a|br|p|ul|ol|li|span|div)[\s>/]/i);
    }
  });

  it('has an entry for every term the pages use (and the glossary page exists in the list)', () => {
    expect(pageList.pages.some((p) => p.file === 'glossary.html')).toBe(true);
    expect(glossary.length).toBeGreaterThanOrEqual(25);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The data pop-ups: examples held to the real code
// ---------------------------------------------------------------------------------------------------------------------

const Envelope = z.union([
  z.object({ success: z.literal(true), data: z.unknown(), count: z.number().optional() }).strict(),
  z.object({ success: z.literal(false), error: z.string(), code: z.string().optional(), retryable: z.boolean().optional() }).strict(),
]);

const LINE_TYPES = ['progress', 'console', 'result', 'error'];

function parseJson(code: string): any {
  return JSON.parse(code);
}

type Validator = (block: Block, entry: Entry) => void | Promise<void>;

/** A listing with only the fields scoring reads filled in (what the lesson prints), the rest empty, plus the profile and the date. */
function scoreInput(code: string): { profile: ProjectProfile; candidate: SearchCandidate; now: Date } {
  const raw = parseJson(code) as { now: string; profile: unknown; candidate: Partial<SearchCandidate> };
  const empty: SearchCandidate = {
    opportunityId: 'example', opportunityNumber: null, title: null, status: 'posted', category: null, agencyCode: null, agencyName: null,
    topLevelAgencyCode: null, purpose: null, description: null, postDate: null, closeDate: null, awardCeiling: null, awardFloor: null,
    estimatedTotalProgramFunding: null, expectedNumberOfAwards: null, isCostSharing: null, applicantTypes: [], fundingCategories: [],
    assistanceListings: [], additionalInfoUrl: null,
  };
  return { profile: ProjectProfileSchema.parse(raw.profile) as ProjectProfile, candidate: { ...empty, ...raw.candidate }, now: new Date(`${raw.now}T00:00:00Z`) };
}


const PREPARE_ID = '41eb2492-6242-49f8-89ae-17d15c068be4';
const PREPARE_STATUSES = ['idle', 'ingesting', 'extracting', 'ready', 'failed'];

/** Runs one job through the real PrepareManager with a fake store and a fake process runner, and returns where it ended. */
async function runPrepare(c: { ingest: Partial<StepResult>; extract: Partial<StepResult> | null; onDisk: 'none' | 'complete' | 'partial' }): Promise<PrepareState> {
  let disk: 'none' | 'complete' | 'partial' = 'none';
  const store = {
    readRequirements: async () => (disk === 'none' ? null : { status: disk, requirements: [{}] }),
  } as unknown as PackageStore;
  const run: RunStep = async (step) => {
    const given = step === 'ingest' ? c.ingest : c.extract;
    if (step === 'extract') disk = c.onDisk;
    return { exitCode: 0, timedOut: false, errorLine: null, ...(given ?? {}) };
  };
  const recent = new RecentOpportunities();
  recent.remember([PREPARE_ID]);
  const manager = new PrepareManager({ store: () => store, run, recent, dailyLimit: 5 });
  await manager.start(PREPARE_ID);
  for (let i = 0; i < 200; i++) {
    const state = await manager.status(PREPARE_ID);
    if (state.status !== 'ingesting' && state.status !== 'extracting') return state;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('the prepare job did not finish');
}

/** A normalized document built from the small description a lesson prints (pages of text, or sections). */
function demoDocument(d: { documentId: string; authority: VerifiableDocument['authority']; kind: 'pdf' | 'html'; pages?: string[]; sections?: Array<{ id: string; heading: string | null; text: string }> }): VerifiableDocument {
  const base = { schemaVersion: 1 as const, documentId: d.documentId, processorId: 'demo', processorVersion: '1', warnings: [] };
  const normalized: NormalizedDocument =
    d.kind === 'pdf'
      ? { ...base, kind: 'pdf', pageCount: (d.pages ?? []).length, pages: (d.pages ?? []).map((text, i) => ({ page: i + 1, text, headings: [] })) }
      : { ...base, kind: 'html', title: null, sourceUrl: null, links: [], sections: (d.sections ?? []).map((x) => ({ ...x, level: 2 })) };
  return { documentId: d.documentId, authority: d.authority, normalized };
}

/** A page of the given number of characters, written as lines of 999 characters so that a long page can be cut on line breaks. */
function pageOfChars(chars: number): string {
  if (chars <= 1000) return 'x'.repeat(chars);
  return Array.from({ length: Math.ceil(chars / 1000) }, () => 'x'.repeat(999)).join('\n');
}

// ---- Assess examples: small descriptions turned into the real objects ---------------------------------------------------

/** A model that answers with exactly this JSON, so a lesson can show what code does with an answer. */
const scriptedAnswer = (answer: unknown): LlmFn => async () => ({ text: JSON.stringify(answer), stopReason: 'end_turn', model: 'scripted', inputTokens: 0, outputTokens: 0 });

/** Facts as the lessons print them (a key and a value) turned into stated facts. */
function statedFacts(values: Record<string, unknown>): ProjectFacts {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, provenance: 'user' }])) as ProjectFacts;
}

const REQUIREMENT_DEFAULTS: Requirement = {
  id: 'req-00000001', opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4', category: 'funding', topic: 'minimum_request', title: 'Requirement',
  description: 'A requirement.', mandatory: true, programVariant: null, appliesWhen: [], evidenceNeeded: [], sources: [], reviewStatus: 'unreviewed',
} as unknown as Requirement;

const demoRequirement = (over: Record<string, unknown> = {}): Requirement => ({ ...REQUIREMENT_DEFAULTS, ...over }) as Requirement;

const demoFinding = (over: Record<string, unknown>): Finding => ({
  requirementId: 'req-00000001', title: 'Requirement', category: 'readiness', topic: 'other', mandatory: true, status: 'unknown', gap: false, method: 'none',
  provisional: true, explanation: 'x', factsUsed: [], missingFacts: [], sources: [], requirementReviewStatus: 'unreviewed', ...over,
}) as Finding;

const validators: Record<string, Validator> = {
  PageStateKeys: (b) => {
    const example = Object.keys(parseJson(b.code) as Record<string, unknown>).sort();
    const lines = readFileSync(join(ROOT, 'public/js/nofo.js'), 'utf-8').split(/\r?\n/);
    const start = lines.findIndex((l) => l.startsWith('  var state = {'));
    const end = lines.findIndex((l, i) => i > start && l === '  };');
    expect(start).toBeGreaterThan(-1);
    const keys = lines.slice(start + 1, end).map((l) => /^ {4}(\w+):/.exec(l)?.[1]).filter((k): k is string => !!k).sort();
    expect(example).toEqual(keys);
  },
  DemoRecording: (b) => {
    const { DemoUtil } = loadScript('public/js/demo-util.js') as { DemoUtil: { validateRecording(r: unknown): { ok: boolean; error?: string }; scheduleLines(lines: unknown[], cap: number, speed: number, budget: number): Array<{ delay: number }> } };
    const recording = parseJson(b.code) as { discover: Array<{ lines: unknown[] }> };
    expect(DemoUtil.validateRecording(recording)).toEqual({ ok: true });
    // A turn that took four seconds of real time replays within the budget.
    const total = DemoUtil.scheduleLines(recording.discover[0].lines, 2500, 1, 1800).reduce((sum, s) => sum + s.delay, 0);
    expect(total).toBeLessThanOrEqual(1800);
  },
  FactChecks: async (b) => {
    const { messages, cases } = parseJson(b.code) as {
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
      cases: Array<{ name: string; model: Record<string, unknown>; kept: string[]; rejected: Array<{ key: string; reason: string }> }>;
    };
    for (const c of cases) {
      const wire = Object.fromEntries(FACT_KEYS.map((key) => [key, c.model[key] ?? { present: false, value: '', quote: '' }]));
      const got = await extractFacts({ messages, llm: scriptedAnswer(wire) });
      expect(Object.keys(got.facts).sort(), c.name).toEqual([...c.kept].sort());
      expect(got.rejected, c.name).toEqual(c.rejected);
    }
  },
  CheckCases: (b) => {
    const cases = parseJson(b.code) as Array<{ name: string; requirement: Record<string, unknown>; facts: Record<string, unknown>; applicability?: string; status: string; gap: boolean; missing: string[] }>;
    for (const c of cases) {
      const facts = statedFacts(c.facts);
      const outcome = evaluateCheck(demoRequirement(c.requirement), facts, deriveArithmetic(facts));
      expect(outcome, c.name).not.toBeNull();
      expect(outcome?.applicability, c.name).toBe(c.applicability ?? 'applies');
      expect(outcome?.status, c.name).toBe(c.status);
      expect(outcome?.gap, c.name).toBe(c.gap);
      expect(outcome?.missingFacts, c.name).toEqual(c.missing);
    }
  },
  Arithmetic: (b) => {
    const rows = parseJson(b.code) as Array<{ facts: Record<string, unknown>; federalSharePct: number | null; nonFederalSharePct: number | null; totalSource: string; consistency: string; assumptions: string[] }>;
    for (const row of rows) {
      const d = deriveArithmetic(statedFacts(row.facts));
      expect(d.federalSharePct).toBe(row.federalSharePct);
      expect(d.nonFederalSharePct).toBe(row.nonFederalSharePct);
      expect(d.totalSource).toBe(row.totalSource);
      expect(d.consistency.status).toBe(row.consistency);
      expect(d.assumptions).toEqual(row.assumptions);
    }
  },
  InterpretChecks: async (b) => {
    const c = parseJson(b.code) as { facts: Record<string, unknown>; asked: string[]; model: unknown[]; kept: Record<string, string>; notKept: string[] };
    const result = await interpretBatch({
      llm: scriptedAnswer({ assessments: c.model }),
      facts: statedFacts(c.facts),
      requirements: c.asked.map((id) => demoRequirement({ id, category: 'eligibility', topic: 'project_type', sources: [{ quote: 'q' }] })),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.fromEntries([...result.results].map(([id, v]) => [id, v.status]))).toEqual(c.kept);
    const answered = (c.model as Array<{ requirementId: string }>).map((m) => m.requirementId);
    expect([...new Set(answered.filter((id) => !result.results.has(id)))]).toEqual(c.notKept);
  },
  AnswerCases: (b) => {
    const cases = parseJson(b.code) as Array<{ name: string; finding: Record<string, unknown>; answer: Record<string, unknown>; status: string; gap: boolean; method: string }>;
    for (const c of cases) {
      const answers = { 'req-00000001': { covers: ['req-00000001'], ...c.answer } } as unknown as Parameters<typeof applyAnswers>[1];
      const got = applyAnswers([demoFinding(c.finding)], answers)[0];
      expect(got.status, c.name).toBe(c.status);
      expect(got.gap, c.name).toBe(c.gap);
      expect(got.method, c.name).toBe(c.method);
      expect(got.provisional, c.name).toBe(true);
    }
  },
  PickStage: (b) => {
    const cases = parseJson(b.code) as Array<{ open: [number, number, number]; lastStage: number; newMessage: boolean; stage: number; size: number; why: string }>;
    for (const c of cases) expect(pickStage(c.open, c.lastStage, c.newMessage), c.why).toEqual({ stage: c.stage, size: c.size });
  },
  StageCases: (b) => {
    const c = parseJson(b.code) as {
      requirements: Array<{ id: string; category: string; title: string; description: string }>;
      proposed: unknown; result: Array<{ title: string; requirementIds: string[]; questionGroups: string[] }>; rejectedPlan: unknown;
    };
    const file = { requirements: c.requirements } as unknown as RequirementsFile;
    expect(validateStages(c.proposed, file)?.map((x) => ({ title: x.title, requirementIds: x.requirementIds, questionGroups: x.questionGroups }))).toEqual(c.result);
    expect(validateStages(c.rejectedPlan, file), 'a plan whose words fail the checks is not used').toBeNull();
  },
  ManifestDocument: (b) => void ManifestDocumentSchema.parse(parseJson(b.code)),
  Coverage: (b) => void CoverageSchema.parse(parseJson(b.code)),
  NormalizedDocument: (b) => void NormalizedDocumentSchema.parse(parseJson(b.code)),
  WireEnvelope: (b) => {
    const envelope = WireEnvelopeSchema.parse(parseJson(b.code));
    expect(envelope.requirements.length).toBeGreaterThan(0);
    for (const item of envelope.requirements) void WireRequirementSchema.parse(item);
  },
  Requirement: (b) => void RequirementSchema.parse(parseJson(b.code)),
  UrlChecks: (b) => {
    for (const c of parseJson(b.code) as Array<{ url: string; allowed: boolean; kind?: string }>) {
      let kind: string | undefined;
      try {
        assertSafeUrl(new URL(c.url));
      } catch (error) {
        kind = error instanceof DownloadError ? error.kind : 'other';
      }
      expect(kind === undefined, c.url).toBe(c.allowed);
      expect(kind, c.url).toBe(c.kind);
    }
  },
  SniffCases: (b) => {
    for (const c of parseJson(b.code) as Array<{ name: string; text?: string; hex?: string; detected: string }>) {
      const bytes = c.hex !== undefined ? Buffer.from(c.hex, 'hex') : Buffer.from(c.text ?? '', 'utf-8');
      expect(detectType(bytes), c.name).toBe(c.detected);
    }
  },
  ChunkCases: (b) => {
    for (const c of parseJson(b.code) as Array<{ name: string; pages: number[]; batches: Array<{ id: string; overlap: number }> }>) {
      const doc = demoDocument({ documentId: 'sg-demo', authority: 'controlling', kind: 'pdf', pages: c.pages.map(pageOfChars) });
      const got = makeBatches({ documentId: 'sg-demo', title: 'Demo', authority: 'controlling', normalized: doc.normalized }).map((x) => ({ id: x.id, overlap: x.overlapUnits }));
      expect(got, c.name).toEqual(c.batches);
    }
  },
  QuoteChecks: (b) => {
    const { documents, cases } = parseJson(b.code) as {
      documents: Array<Parameters<typeof demoDocument>[0]>;
      cases: Array<{ name: string; claim: { documentId: string; page: number | null; section: string | null; quote: string }; result: string; page?: number; section?: string; corrected?: boolean; note?: string }>;
    };
    const byId = new Map(documents.map((d) => [d.documentId, demoDocument(d)]));
    for (const c of cases) {
      const got = verifySource(c.claim, byId);
      if (c.result === 'ok') {
        expect(got.ok, c.name).toBe(true);
        if (!got.ok) continue;
        expect(got.source.page ?? undefined, c.name).toBe(c.page);
        expect(got.source.section ?? undefined, c.name).toBe(c.section);
        expect(got.source.locationCorrected, c.name).toBe(c.corrected);
        expect(got.source.note, c.name).toBe(c.note);
      } else {
        expect(got.ok, c.name).toBe(false);
        if (!got.ok) expect(got.reason, c.name).toBe(c.result);
      }
    }
  },
  MatchKeys: (b) => {
    for (const row of parseJson(b.code) as Array<{ text: string; key: string }>) expect(matchKey(row.text), row.text).toBe(row.key);
  },
  CheckSupport: (b) => {
    for (const row of parseJson(b.code) as Array<{ check: unknown; quote: string; supported: boolean }>) {
      expect(checkSupportedByQuotes(CheckSchema.parse(row.check), [row.quote]), row.quote).toBe(row.supported);
    }
  },
  PrepareState: async (b) => {
    const idle = await new PrepareManager({ store: () => ({ readRequirements: async () => null }) as unknown as PackageStore, run: async () => ({ exitCode: 0, timedOut: false, errorLine: null }), recent: new RecentOpportunities(), dailyLimit: 1 }).status(PREPARE_ID);
    const state = parseJson(b.code) as PrepareState;
    expect(Object.keys(state).sort(), 'same fields as the real PrepareState').toEqual(Object.keys(idle).sort());
    expect(PREPARE_STATUSES).toContain(state.status);
    if (state.status === 'failed') expect(state.failedStep && state.error).toBeTruthy();
    if (state.status === 'ready') expect(typeof state.requirements).toBe('number');
    if (state.status === 'extracting' || state.status === 'ingesting') expect(state.finishedAt).toBeNull();
  },
  PrepareOutcomes: async (b) => {
    const cases = parseJson(b.code) as Array<{ name: string; ingest: Partial<StepResult>; extract: Partial<StepResult> | null; onDisk: 'none' | 'complete' | 'partial'; status: string; failedStep: string | null; partial: boolean; shows: string }>;
    for (const c of cases) {
      const got = await runPrepare(c);
      expect(got.status, c.name).toBe(c.status);
      expect(got.failedStep, c.name).toBe(c.failedStep);
      expect(got.partial, c.name).toBe(c.partial);
      expect(got.message, c.name).toContain(c.shows);
    }
  },
  ReplyChecks: (b) => {
    const { material, cases } = parseJson(b.code) as { material: string; cases: Array<{ name: string; reason: string | null; reply: string; needsQuestion?: boolean; forbidQuestion?: boolean }> };
    const checked = replyMaterial(material);
    for (const c of cases) {
      const result = inspectReplyText(c.reply, checked, { needsQuestion: c.needsQuestion, forbidQuestion: c.forbidQuestion });
      expect(result.reason, `reply check: ${c.name}`).toBe(c.reason);
    }
    expect(cases.filter((c) => c.reason === null).length, 'one reply must pass').toBe(1);
  },
  AskStage: (b) => {
    const { profile, cases } = parseJson(b.code) as { profile: unknown; cases: Array<{ messageCount: number; forced: boolean; ask: string[]; why: string }> };
    const parsed = ProjectProfileSchema.parse(profile) as ProjectProfile;
    for (const c of cases) expect(guidedQuestions(parsed, c.messageCount, c.forced).map((q) => q.id), c.why).toEqual(c.ask);
  },
  ScoreInput: (b) => void scoreInput(b.code),
  ScoreResult: (b, entry) => {
    const input = scoreInput((entry.blocks.find((x) => x.schema === 'ScoreInput') as Block).code);
    const expected = parseJson(b.code) as { score: number; match: string; parts: Array<{ label: string; points: number }>; watchOuts: string[] };
    const got = scoreCandidate(input.candidate, { profile: input.profile, now: input.now });
    expect(got.score).toBe(expected.score);
    expect(got.match).toBe(expected.match);
    expect(got.parts).toEqual(expected.parts);
    expect(got.watch).toEqual(expected.watchOuts);
    expect(got.parts.reduce((sum, p) => sum + p.points, 0), 'the parts add up to the score').toBe(got.score);
  },
  FamilyKeys: (b) => {
    for (const row of parseJson(b.code) as Array<{ title: string; key: string }>) expect(familyKey(row.title), row.title).toBe(row.key);
  },
  DiscoverInputSchema: (b) => void DiscoverInputSchema.parse(parseJson(b.code)),
  ProjectProfileSchema: (b) => void ProjectProfileSchema.parse(parseJson(b.code)),
  ProjectFactsSchema: (b) => void ProjectFactsSchema.parse(parseJson(b.code)),
  AssessInputSchema: (b) => void AssessInputSchema.parse(parseJson(b.code)),
  Envelope: (b) => void Envelope.parse(parseJson(b.code)),
  NdjsonLines: (b) => {
    const lines = b.code.split('\n').filter(Boolean);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      const value = JSON.parse(line);
      expect(LINE_TYPES, line).toContain(value.type);
      if (value.type === 'progress') {
        expect(typeof value.id).toBe('string');
        expect(['running', 'done', 'failed']).toContain(value.status);
        expect(typeof value.message).toBe('string');
      }
      if (value.type === 'result') expect('data' in value).toBe(true);
      if (value.type === 'error') {
        expect(typeof value.error).toBe('string');
        expect(typeof value.retryable).toBe('boolean');
      }
    }
  },
  ExplainText: (b) => expect(checkExplanation(parseJson(b.code).explanation), 'the explanation must pass the real text check').not.toBeNull(),
  ProfileWire: (b) => {
    const result = verifyWire(parseJson(b.code), b.messages as string[]);
    expect(result.rejected, 'a correct model answer must lose nothing').toEqual([]);
    expect(result.profile.projectTypes.length).toBeGreaterThan(0);
  },
  ProfileFromWire: (b, entry) => {
    const wireBlock = entry.blocks.find((x) => x.schema === 'ProfileWire') as Block;
    const result = verifyWire(parseJson(wireBlock.code), b.messages as string[]);
    expect(result.profile, 'the printed profile must be what code really makes of the printed answer').toEqual(parseJson(b.code));
  },
  ProfileRejects: (b) => {
    const result = verifyWire(parseJson(b.code), b.messages as string[]);
    expect(result.rejected).toContain(b.expectRejected);
    expect(result.profile.applicantType).toBeUndefined();
  },
  SearchPlans: (b) => {
    const profile = ProjectProfileSchema.parse(parseJson(shapes['profile-shape'].blocks[0].code)) as ProjectProfile;
    const bodies = primaryPlans(profile, { includeHistorical: false }).map((p) => p.body);
    expect(bodies, 'the printed requests must be what the code really builds for the example profile').toEqual(parseJson(b.code));
  },
  SimplerSearchResponse: (b) => {
    const result = parseSearchResponse(parseJson(b.code));
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.skipped).toBe(0);
  },
  ApplyProgress: (b) => {
    const { events, steps } = parseJson(b.code) as { events: unknown[]; steps: unknown[] };
    expect(events.reduce<unknown[]>((all, event) => discoverUtil.applyProgress(all, event), [])).toEqual(steps);
  },
};

describe('the data pop-ups (learn-shapes.js)', () => {
  const ids = Object.keys(shapes);

  it('has the entries the pages ask for, each with an intro, at least one block and a way to read more or a table', () => {
    expect(ids.length).toBeGreaterThanOrEqual(10);
    for (const id of ids) {
      const e = shapes[id];
      expect(e.title.length, id).toBeGreaterThan(2);
      expect(e.kicker.length, id).toBeGreaterThan(2);
      expect(e.intro.length, id).toBeGreaterThan(0);
      expect(e.blocks.length, id).toBeGreaterThan(0);
      expect(e.table?.length || e.links?.length, id).toBeTruthy();
    }
  });

  it('says who fills in each field using only the four known actors, and its links resolve', () => {
    for (const id of ids) {
      for (const row of shapes[id].table ?? []) {
        expect(['you', 'model', 'code', 'api'], `${id}: ${row.name}`).toContain(row.who);
        expect(row.check.length, `${id}: ${row.name}`).toBeGreaterThan(3);
      }
      for (const link of shapes[id].links ?? []) expect(resolves(link.href), `${id}: ${link.href}`).toBeNull();
    }
  });

  it('gives every block a known language, and says whether it is checked, quoted or illustrative', () => {
    for (const id of ids) {
      for (const b of shapes[id].blocks) {
        expect(util.languageLabel(b.lang), `${id}: ${b.label}`).not.toBeNull();
        expect(b.schema || b.source || b.illustrative, `${id}: ${b.label} needs schema, source or illustrative`).toBeTruthy();
      }
    }
  });

  it('holds every checked example to the real code', async () => {
    let checked = 0;
    for (const id of ids) {
      for (const b of shapes[id].blocks) {
        if (!b.schema) continue;
        const validate = validators[b.schema];
        expect(validate, `${id}: no validator named ${b.schema}`).toBeDefined();
        await validate(b, shapes[id]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(12);
  });

  it('holds every quoted block to the real file', () => {
    let checked = 0;
    for (const id of ids) {
      for (const b of shapes[id].blocks) {
        if (!b.source) continue;
        expect(snippetProblem(b.code, b.source), `${id}: ${b.label}`).toBeNull();
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });
});

describe('the pages are served as they are', () => {
  it('serves the lessons, the scripts and the highlighter as static files from the app', async () => {
    const { createApp } = await import('./api-server.js');
    const server = createApp().listen(0);
    try {
      const { port } = server.address() as { port: number };
      for (const path of ['/learn/', '/learn/calling-an-api.html', '/learn/learn.js', '/css/learn.css', '/vendor/highlightjs/highlight.min.js']) {
        const res = await fetch(`http://127.0.0.1:${port}${path}`);
        expect(res.status, path).toBe(200);
      }
      const index = await (await fetch(`http://127.0.0.1:${port}/learn/`)).text();
      expect(index).toContain('How GrantFlow works');
    } finally {
      server.close();
    }
  });
});
