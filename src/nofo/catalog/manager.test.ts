import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SimplerApiError } from '../simpler/client.js';
import type { OpportunityDetailSource, OpportunitySearchSource } from '../simpler/source.js';
import { CatalogManager, type CatalogManagerDeps } from './manager.js';
import { CatalogStore } from './store.js';

let dir: string;
let store: CatalogStore;
beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'catalog-manager-'));
  store = new CatalogStore(dir);
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hit = (n: number, status = 'posted') => ({ opportunity_id: uuid(n), opportunity_status: status });
const detail = (n: number, extra: Record<string, unknown> = {}) => ({
  opportunity_id: uuid(n),
  opportunity_status: 'posted',
  opportunity_title: 'T' + n,
  attachments: [{ file_name: `n${n}.pdf`, mime_type: 'application/pdf' }],
  competitions: [],
  ...extra,
});

interface Setup {
  hold?: Promise<void>;
  ids?: number[];
  detailFor?: (id: string) => Promise<Record<string, unknown>>;
  over?: Partial<CatalogManagerDeps>;
  calls?: string[];
}

function deps(setup: Setup = {}): CatalogManagerDeps {
  const ids = setup.ids ?? [1, 2];
  const search: OpportunitySearchSource = {
    async searchOpportunities(body) {
      if (setup.hold) await setup.hold;
      const page = body.pagination.page_offset;
      return { candidates: [], totalRecords: ids.length, skipped: 0, raw: { data: page === 1 ? ids.map((n) => hit(n)) : [] } };
    },
  };
  const detailSource: OpportunityDetailSource = {
    async getRawOpportunity(id) {
      setup.calls?.push(id);
      return setup.detailFor ? setup.detailFor(id) : detail(Number(id.slice(-12)));
    },
  };
  return {
    store: () => store,
    sources: () => ({ search, detail: detailSource }),
    minIntervalMs: 0,
    requestDelayMs: 0,
    maxRecordBytes: 100_000,
    maxTotalBytes: 10_000_000,
    sleep: async () => undefined,
    ...setup.over,
  };
}

async function finished(manager: CatalogManager) {
  for (let i = 0; i < 200; i++) {
    const state = await manager.state();
    if (!state.running) return state;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('did not finish');
}

describe('CatalogManager', () => {
  it('finds the open listings, fetches each one on its own and saves only those responses', async () => {
    const calls: string[] = [];
    const manager = new CatalogManager(deps({ calls }));
    const started = await manager.start();
    expect(started.running).toBe(true);
    const state = await finished(manager);
    expect(state.job).toMatchObject({ status: 'done', error: null, unit: 'listings', done: 2, total: 2 });
    expect(calls).toEqual([uuid(1), uuid(2)]);
    expect(state.manifest).toMatchObject({
      source: 'listings',
      kept: 2,
      search: { pages: 1, totalRecordsFirst: 2 },
      detail: { requested: 2, failed: 0, failedIdsSample: [], formsTrimmed: 0 },
    });
    const saved: any[] = [];
    for await (const record of store.records('listings')) saved.push(record);
    // The saved record is the single-listing response, not the search hit.
    expect(saved.map((r) => r.attachments[0].file_name)).toEqual(['n1.pdf', 'n2.pdf']);
    expect(await fs.readdir(join(dir, 'listings'))).toEqual(['manifest.json', 'open.jsonl']);
  });

  it('drops the form definitions from what it saves and says how many', async () => {
    const withForm = (n: number) => detail(n, { competitions: [{ competition_forms: [{ form: { form_id: 'f', form_name: 'SF424', form_json_schema: { big: 1 }, form_ui_schema: {} } }] }] });
    const manager = new CatalogManager(deps({ detailFor: async (id) => withForm(Number(id.slice(-12))) }));
    await manager.start();
    const state = await finished(manager);
    expect(state.manifest!.detail.formsTrimmed).toBe(4);
    const text = await fs.readFile(store.dataPath('listings'), 'utf-8');
    expect(text).not.toContain('form_json_schema');
    expect(text).toContain('SF424');
  });

  it('skips a listing that cannot be fetched, and records which', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => i + 1);
    const manager = new CatalogManager(
      deps({
        ids,
        detailFor: async (id) => {
          if (id === uuid(3)) throw new SimplerApiError('not_found', 'gone', 404);
          return detail(Number(id.slice(-12)));
        },
      })
    );
    await manager.start();
    const state = await finished(manager);
    expect(state.job.status).toBe('done');
    expect(state.manifest).toMatchObject({ kept: 29, detail: { requested: 30, failed: 1, failedIdsSample: [uuid(3)] } });
  });

  it('refuses a second start while running or too soon', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const manager = new CatalogManager(deps({ hold, over: { minIntervalMs: 60_000 } }));
    await manager.start();
    await expect(manager.start()).rejects.toMatchObject({ code: 'BUSY' });
    release();
    expect((await finished(manager)).job.status).toBe('done');
    await expect(manager.start()).rejects.toMatchObject({ code: 'TOO_SOON' });
  });

  it('cancel stops the job, keeps the earlier copy and says so', async () => {
    const first = new CatalogManager(deps());
    await first.start();
    await finished(first);
    const before = await fs.readFile(store.dataPath('listings'), 'utf-8');
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const second = new CatalogManager(deps({ hold, ids: [7, 8, 9] }));
    await second.start();
    second.cancel();
    release();
    const state = await finished(second);
    expect(state.job.status).toBe('cancelled');
    expect(state.job.message).toMatch(/Nothing was changed/);
    expect(await fs.readFile(store.dataPath('listings'), 'utf-8')).toBe(before);
    expect((await fs.readdir(join(dir, 'listings'))).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('a failed run keeps the earlier copy, and its message carries no key, URL or response', async () => {
    const good = new CatalogManager(deps());
    await good.start();
    await finished(good);
    const before = await fs.readFile(store.dataPath('listings'), 'utf-8');
    const ids = Array.from({ length: 30 }, (_, i) => i + 1);
    const bad = new CatalogManager(deps({ ids, detailFor: async () => { throw new SimplerApiError('server', 'https://x.test/?key=SECRET <html>nope</html>', 500); } }));
    await bad.start();
    const state = await finished(bad);
    expect(state.job.status).toBe('failed');
    expect(state.job.error).toMatch(/Too many listings/);
    expect(JSON.stringify(state.job)).not.toMatch(/SECRET|nope|https:/);
    expect(await fs.readFile(store.dataPath('listings'), 'utf-8')).toBe(before);
  });

  it('stops on a rate limit after the first request and explains it', async () => {
    const calls: string[] = [];
    const manager = new CatalogManager(deps({ calls, ids: [1, 2, 3], detailFor: async () => { throw new SimplerApiError('rate_limited', 'x', 429); } }));
    await manager.start();
    const state = await finished(manager);
    expect(calls).toHaveLength(1);
    expect(state.job).toMatchObject({ status: 'failed' });
    expect(state.job.error).toMatch(/limiting requests/);
    expect(state.manifest).toBeNull();
  });

  it('reports a missing key and a failed search in plain words', async () => {
    const noKey = new CatalogManager({ ...deps(), sources: () => { throw new SimplerApiError('config', 'no key'); } });
    await noKey.start();
    expect((await finished(noKey)).job.error).toMatch(/SIMPLER_GRANTS_API_KEY is not set/);
    const broken: OpportunitySearchSource = { async searchOpportunities() { throw new Error('boom https://x.test?token=SECRET'); } };
    const failing = new CatalogManager({ ...deps(), sources: () => ({ search: broken, detail: { getRawOpportunity: async () => detail(1) } }) });
    await failing.start();
    const state = await finished(failing);
    expect(state.job.status).toBe('failed');
    expect(JSON.stringify(state)).not.toMatch(/SECRET|boom/);
  });

  it('fails when the saved file would pass the size limit, and saves nothing', async () => {
    const manager = new CatalogManager(deps({ over: { maxTotalBytes: 100 } }));
    await manager.start();
    const state = await finished(manager);
    expect(state.job.error).toMatch(/larger than the limit/);
    expect(state.manifest).toBeNull();
  });
});
