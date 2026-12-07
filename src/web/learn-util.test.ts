import { readFileSync } from 'fs';
import { join } from 'path';
import vm from 'vm';
import { describe, expect, it } from 'vitest';

// public/learn/learn-util.js is a plain script that sets window.LearnUtil. Load it the way a page would.
const sandbox: Record<string, unknown> = {};
sandbox.window = sandbox;
vm.runInNewContext(readFileSync(join(process.cwd(), 'public/learn/learn-util.js'), 'utf-8'), sandbox);

interface Marked { lines: Array<{ text: string; note: number | null }>; notes: number[] }
interface SourceSpec { path: string; start: number | null; end: number | null }
type Check = { ok: true; first: number; last: number } | { ok: false; reason: string };
const U = sandbox.LearnUtil as {
  parseMarkers(text: string): Marked;
  splitHighlightedLines(html: string): string[];
  parseSourceSpec(spec: string): SourceSpec | null;
  checkSnippet(lines: string[], file: string[], range?: { start: number; end: number } | null): Check;
  safeClass(value: string): string;
  languageLabel(lang: string): string | null;
  highlightLanguage(lang: string): string | null;
};

describe('LearnUtil.parseMarkers', () => {
  it('takes a note number off the end of a line, with a // or # comment sign or none', () => {
    const parsed = U.parseMarkers('const a = 1; // @1\necho hi # @2\n"x": 3 @3\nplain line');
    expect(parsed.lines).toEqual([
      { text: 'const a = 1;', note: 1 },
      { text: 'echo hi', note: 2 },
      { text: '"x": 3', note: 3 },
      { text: 'plain line', note: null },
    ]);
    expect(parsed.notes).toEqual([1, 2, 3]);
  });

  it('does not take an @ that is part of the code', () => {
    const parsed = U.parseMarkers('import x from "@scope/pkg";\nconst mail = "a@b.c"; // not @a marker\n// @1');
    expect(parsed.lines.map((l) => l.note)).toEqual([null, null, 1]);
    expect(parsed.lines[1].text).toBe('const mail = "a@b.c"; // not @a marker');
  });

  it('drops blank lines at the start and the end, and trailing spaces, and normalises line endings', () => {
    const parsed = U.parseMarkers('\n\r\n  a  \r\n\r\n  b\n\n');
    expect(parsed.lines.map((l) => l.text)).toEqual(['  a', '', '  b']);
  });
});

describe('LearnUtil.splitHighlightedLines', () => {
  it('returns one balanced string per line, closing and reopening a span that runs over a line break', () => {
    const lines = U.splitHighlightedLines('a <span class="c">one\ntwo</span> b\nlast');
    expect(lines).toEqual(['a <span class="c">one</span>', '<span class="c">two</span> b', 'last']);
  });

  it('handles nested spans and empty lines', () => {
    const lines = U.splitHighlightedLines('<span class="a">x<span class="b">y\n\nz</span></span>');
    expect(lines).toEqual([
      '<span class="a">x<span class="b">y</span></span>',
      '<span class="a"><span class="b"></span></span>',
      '<span class="a"><span class="b">z</span></span>',
    ]);
  });

  it('keeps escaped markup as text: a snippet that contains tags cannot add any', () => {
    const lines = U.splitHighlightedLines('&lt;script&gt;alert(1)&lt;/script&gt;\n&lt;b&gt;');
    expect(lines).toEqual(['&lt;script&gt;alert(1)&lt;/script&gt;', '&lt;b&gt;']);
    for (const line of lines) expect(line).not.toMatch(/<(?!span|\/span)/);
  });

  it('gives as many lines as the code has, for output of the real highlighter', () => {
    const hljs = (() => {
      const box: Record<string, unknown> = {};
      box.window = box;
      box.self = box;
      vm.runInNewContext(readFileSync(join(process.cwd(), 'public/vendor/highlightjs/highlight.min.js'), 'utf-8'), box);
      return box.hljs as { highlight(code: string, opts: { language: string; ignoreIllegals: boolean }): { value: string } };
    })();
    const code = '/* a block\n   comment */\nconst s = `one\ntwo ${1 + 1}`;\nfunction f(a: number): string {\n  return "x"; // done\n}';
    const html = hljs.highlight(code, { language: 'typescript', ignoreIllegals: true }).value;
    const lines = U.splitHighlightedLines(html);
    expect(lines).toHaveLength(code.split('\n').length);
    for (const line of lines) {
      expect((line.match(/<span/g) ?? []).length).toBe((line.match(/<\/span>/g) ?? []).length);
    }
  });
});

describe('LearnUtil.parseSourceSpec', () => {
  it('reads a path with an optional line or range', () => {
    expect(U.parseSourceSpec('src/a/b.ts')).toEqual({ path: 'src/a/b.ts', start: null, end: null });
    expect(U.parseSourceSpec('src/a/b.ts:7')).toEqual({ path: 'src/a/b.ts', start: 7, end: 7 });
    expect(U.parseSourceSpec('public/js/x.js:10-20')).toEqual({ path: 'public/js/x.js', start: 10, end: 20 });
  });

  it('refuses anything that is not a plain relative path', () => {
    for (const bad of ['', '/etc/passwd', '../secret.ts', 'src/../../x.ts', 'src/a.ts:9-3', 'a b.ts', 'src/a.ts;rm', 'http://x/y.ts']) {
      expect(U.parseSourceSpec(bad)).toBeNull();
    }
  });
});

describe('LearnUtil.checkSnippet', () => {
  const file = ['import x;', '', 'function a() {', '  one();', '', '  two();', '  three();', '}', '', 'function b() {}'];

  it('accepts lines that follow each other in the file, ignoring indentation and blank lines, and says where', () => {
    expect(U.checkSnippet(['function a() {', 'one();', 'two();'], file)).toEqual({ ok: true, first: 3, last: 6 });
  });

  it('refuses a snippet that skips a line without saying so', () => {
    const result = U.checkSnippet(['function a() {', 'two();'], file);
    expect(result.ok).toBe(false);
    expect((result as { reason: string }).reason).toContain('two();');
  });

  it('allows a gap only where the snippet has an elision line', () => {
    expect(U.checkSnippet(['function a() {', '// ...', 'three();', '}'], file)).toEqual({ ok: true, first: 3, last: 8 });
    expect(U.checkSnippet(['function a() {', '...', '}'], file).ok).toBe(true);
  });

  it('refuses lines in the wrong order or lines that are not in the file', () => {
    expect(U.checkSnippet(['two();', 'one();'], file).ok).toBe(false);
    expect(U.checkSnippet(['function c() {}'], file).ok).toBe(false);
    expect(U.checkSnippet([], file).ok).toBe(false);
  });

  it('holds the whole match to the printed line range', () => {
    expect(U.checkSnippet(['one();', 'two();'], file, { start: 4, end: 6 }).ok).toBe(true);
    expect(U.checkSnippet(['one();', 'two();'], file, { start: 4, end: 5 }).ok).toBe(false);
    expect(U.checkSnippet(['one();', 'two();'], file, { start: 5, end: 9 }).ok).toBe(false);
  });
});

describe('LearnUtil.safeClass and languages', () => {
  it('keeps highlight.js class lists and drops anything else', () => {
    expect(U.safeClass('hljs-title function_')).toBe('hljs-title function_');
    expect(U.safeClass('x" onmouseover="alert(1)')).toBe('');
    expect(U.safeClass('')).toBe('');
  });

  it('knows the languages the lessons use', () => {
    for (const lang of ['ts', 'js', 'json', 'bash', 'text', 'http', 'html', 'css']) expect(U.languageLabel(lang)).not.toBeNull();
    expect(U.languageLabel('cobol')).toBeNull();
    expect(U.highlightLanguage('ts')).toBe('typescript');
    expect(U.highlightLanguage('text')).toBe('plaintext');
  });
});
