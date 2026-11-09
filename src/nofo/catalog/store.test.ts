import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CatalogStore, type Manifest } from './store.js';

let dir: string;
let store: CatalogStore;
beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'catalog-store-'));
  store = new CatalogStore(dir);
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const manifest = (over: Partial<Manifest> = {}): Manifest => ({
  source: 'listings',
  startedAt: '2026-11-07T10:00:00.000Z',
  finishedAt: '2026-11-07T10:01:00.000Z',
  kept: 2,
  bytes: 10,
  search: { pages: 1, pageSize: 250, totalRecordsFirst: 2, totalRecordsLast: 2, duplicates: 0, invalid: 0 },
  detail: { requested: 2, failed: 0, failedIdsSample: [], formsTrimmed: 0 },
  ...over,
});

describe('CatalogStore', () => {
  it('has no manifest before anything is saved', async () => {
    expect(await store.manifest('listings')).toBeNull();
  });

  it('commits a finished download and reads its records back, bad lines as null', async () => {
    const temp = await store.tempPath('listings', 'open');
    await fs.writeFile(temp, '{"a":1}\n\nnot json\n{"b":2}\n');
    await store.commit('listings', temp, manifest());
    expect(await store.manifest('listings')).toEqual(manifest());
    const rows: unknown[] = [];
    for await (const row of store.records('listings')) rows.push(row);
    expect(rows).toEqual([{ a: 1 }, null, { b: 2 }]);
  });

  it('keeps the earlier copy when a later one is not committed, and replaces it when it is', async () => {
    const first = await store.tempPath('listings', 'open');
    await fs.writeFile(first, '{"v":1}\n');
    await store.commit('listings', first, manifest());
    const abandoned = await store.tempPath('listings', 'open');
    await fs.writeFile(abandoned, '{"v":2}\n');
    await store.clearTemp('listings');
    await expect(fs.access(abandoned)).rejects.toThrow();
    expect(await fs.readFile(store.dataPath('listings'), 'utf-8')).toBe('{"v":1}\n');
    const second = await store.tempPath('listings', 'open');
    await fs.writeFile(second, '{"v":2}\n');
    await store.commit('listings', second, manifest({ finishedAt: '2026-11-08T10:00:00.000Z' }));
    expect((await store.manifest('listings'))!.finishedAt).toBe('2026-11-08T10:00:00.000Z');
  });

  it('fails closed on a manifest that is not ours or does not match its source', async () => {
    await fs.mkdir(join(dir, 'listings'), { recursive: true });
    await fs.writeFile(join(dir, 'listings', 'open.jsonl'), '');
    await fs.writeFile(join(dir, 'listings', 'manifest.json'), '{"source":"paging","extra":true}');
    expect(await store.manifest('listings')).toBeNull();
    await fs.writeFile(join(dir, 'listings', 'manifest.json'), JSON.stringify({ ...manifest(), source: 'paging' }));
    expect(await store.manifest('listings')).toBeNull();
    // The old two-source manifest shape is not ours any more.
    await fs.writeFile(join(dir, 'listings', 'manifest.json'), JSON.stringify({ source: 'listings', startedAt: 'a', finishedAt: 'b', kept: 1, bytes: 1, paging: {} }));
    expect(await store.manifest('listings')).toBeNull();
  });

  it('finds one record by id, ignoring case, and returns null for an unknown id', async () => {
    const temp = await store.tempPath('listings', 'open');
    await fs.writeFile(temp, '{"opportunity_id":"aaaaaaaa-0000-4000-8000-000000000001","n":1}\nnot json\n{"opportunity_id":"aaaaaaaa-0000-4000-8000-000000000002","n":2}\n');
    await store.commit('listings', temp, manifest());
    expect(await store.find('listings', 'AAAAAAAA-0000-4000-8000-000000000002')).toEqual({ opportunity_id: 'aaaaaaaa-0000-4000-8000-000000000002', n: 2 });
    expect(await store.find('listings', 'aaaaaaaa-0000-4000-8000-000000000009')).toBeNull();
  });

  it('refuses a manifest that does not validate', async () => {
    const temp = await store.tempPath('listings', 'open');
    await fs.writeFile(temp, '');
    await expect(store.commit('listings', temp, manifest({ kept: -1 }))).rejects.toThrow();
  });
});
