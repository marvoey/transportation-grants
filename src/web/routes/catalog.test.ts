import express from 'express';
import { promises as fs } from 'fs';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { CatalogManager } from '../../nofo/catalog/manager.js';
import { CatalogStore } from '../../nofo/catalog/store.js';
import type { OpportunityDetailSource, OpportunitySearchSource } from '../../nofo/simpler/source.js';
import { errorHandler } from '../middleware/error-handler.js';
import { ApiSchemaError, LISTING_PATH } from '../../nofo/catalog/api-schema.js';
import { createCatalogRouter, type CatalogRouterDeps } from './catalog.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const record = (n: number, status = 'posted', extra: Record<string, unknown> = {}) => ({
  opportunity_id: uuid(n),
  opportunity_title: 'Listing ' + n,
  opportunity_status: status,
  category: 'discretionary',
  agency_name: 'Department A',
  top_level_agency_code: 'AAA',
  top_level_agency_name: 'Department A',
  summary: { summary_description: '<p>Hi</p>', close_date: '2026-12-01', post_date: '2026-10-01', applicant_types: ['other'], award_ceiling: 100 },
  attachments: n === 1 ? [{ file_name: 'Final_NOFO.pdf', file_description: 'The NOFO', mime_type: 'application/pdf' }] : [],
  competitions: [],
  ...extra,
});

async function start(options: { configured?: boolean; hold?: Promise<void>; deps?: CatalogRouterDeps; minIntervalMs?: number } = {}) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'catalog-route-'));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new CatalogStore(dir);
  const search: OpportunitySearchSource = {
    async searchOpportunities(body) {
      if (options.hold) await options.hold;
      const hits = [record(1), record(2, 'forecasted')].map((r) => ({ opportunity_id: r.opportunity_id, opportunity_status: r.opportunity_status }));
      return { candidates: [], totalRecords: 2, skipped: 0, raw: { data: body.pagination.page_offset === 1 ? hits : [] } };
    },
  };
  const detail: OpportunityDetailSource = {
    async getRawOpportunity(id) {
      return record(Number(id.slice(-12)), id === uuid(2) ? 'forecasted' : 'posted');
    },
  };
  const manager = new CatalogManager({
    store: () => store,
    sources: () => ({ search, detail }),
    minIntervalMs: options.minIntervalMs ?? 0,
    requestDelayMs: 0,
    maxRecordBytes: 100_000,
    maxTotalBytes: 10_000_000,
    sleep: async () => undefined,
  });
  const app = express();
  app.use(express.json());
  app.use('/api/catalog', createCatalogRouter({ store, manager, isConfigured: () => options.configured !== false, today: () => '2026-11-07', ...options.deps }));
  app.use(errorHandler);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { store, dir, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/catalog` };
}

const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};
const get = async (url: string) => {
  const r = await fetch(url);
  return { status: r.status, body: (await r.json().catch(() => null)) as any, headers: r.headers };
};
async function idle(base: string) {
  for (let i = 0; i < 400; i++) {
    const { body } = await get(`${base}/status`);
    if (!body.data.running) return body.data;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('still running');
}

describe('POST /start', () => {
  it('rejects a body with anything in it', async () => {
    const { base } = await start();
    for (const body of [{ sources: ['extract'] }, { path: '/x' }]) {
      const r = await post(`${base}/start`, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.code).toBe('VALIDATION_ERROR');
    }
  });

  it('says so when the server has no Simpler key, and starts nothing', async () => {
    const { base } = await start({ configured: false });
    const r = await post(`${base}/start`, {});
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('MISSING_CONFIG');
    expect((await get(`${base}/status`)).body.data.configured).toBe(false);
  });

  it('refuses a second start while one runs, then reports the download done', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const { base } = await start({ hold });
    const first = await post(`${base}/start`, {});
    expect(first.status).toBe(200);
    expect(first.body.data.running).toBe(true);
    const second = await post(`${base}/start`, {});
    expect(second.status).toBe(429);
    expect(second.body.error).toMatch(/already running/);
    release();
    const done = await idle(base);
    expect(done.job.status).toBe('done');
    expect(done.manifest.kept).toBe(2);
  });

  it('enforces the wait between starts', async () => {
    const { base } = await start({ minIntervalMs: 60_000 });
    expect((await post(`${base}/start`, {})).status).toBe(200);
    await idle(base);
    const again = await post(`${base}/start`, {});
    expect(again.status).toBe(429);
    expect(again.body.error).toMatch(/wait/);
  });
});

async function downloaded() {
  const ctx = await start();
  await post(`${ctx.base}/start`, {});
  await idle(ctx.base);
  return ctx;
}

describe('GET /stats', () => {
  it('is empty before anything is downloaded', async () => {
    const { base } = await start();
    const { status, body } = await get(`${base}/stats`);
    expect(status).toBe(200);
    expect(body.data).toBeNull();
  });

  it('summarizes the download, including documents, with no listing text in the response', async () => {
    const { base } = await downloaded();
    const { body } = await get(`${base}/stats`);
    expect(body.data.stats.total).toBe(2);
    expect(Object.fromEntries(body.data.stats.byStatus.map((r: any) => [r.key, r.count]))).toEqual({ posted: 1, forecasted: 1 });
    expect(body.data.stats.findings.find((f: any) => f.id === 'description-html')).toMatchObject({ count: 2, of: 2 });
    expect(body.data.stats.documents).toMatchObject({ withList: 2, withDocuments: 1, totalDocuments: 1, mentionsNofo: 1 });
    expect(JSON.stringify(body.data.stats)).not.toMatch(/<p>|Final_NOFO/);
    // The schema of a listing is inferred from what was saved, so it includes the documents.
    const schema = body.data.schema;
    expect(schema.records).toBe(2);
    expect(schema.jsonSchema.$schema).toMatch(/json-schema\.org/);
    expect(schema.jsonSchema.properties.opportunity_id).toMatchObject({ type: 'string', format: 'uuid' });
    expect(schema.fields.find((f: any) => f.path === 'attachments[].file_name')).toBeTruthy();
    expect(JSON.stringify(schema)).not.toMatch(/<p>|Final_NOFO/);
  });
});

describe('GET /listings', () => {
  it('is empty before a download', async () => {
    const { base } = await start();
    const { status, body } = await get(`${base}/listings`);
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ total: 0, of: 0, rows: [] });
  });

  it('lists the saved listings and filters on documents', async () => {
    const { base } = await downloaded();
    const all = (await get(`${base}/listings`)).body.data;
    expect(all).toMatchObject({ total: 2, of: 2, page: 1 });
    expect(all.rows[0]).toMatchObject({ id: uuid(1), documentCount: 1, mentionsNofo: true, documentNames: ['Final_NOFO.pdf'] });
    const withDocs = (await get(`${base}/listings?hasDocuments=yes`)).body.data;
    expect(withDocs.rows.map((r: any) => r.id)).toEqual([uuid(1)]);
    const without = (await get(`${base}/listings?hasDocuments=no&status=forecasted&q=listing`)).body.data;
    expect(without.rows.map((r: any) => r.id)).toEqual([uuid(2)]);
  });

  it('rejects unknown or invalid filters', async () => {
    const { base } = await downloaded();
    for (const query of ['?hasDocuments=maybe', '?page=0', '?extra=1', '?status=closed', `?q=${'x'.repeat(101)}`]) {
      const r = await get(`${base}/listings${query}`);
      expect(r.status, query).toBe(400);
      expect(r.body.code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('GET /listing/:id', () => {
  it('returns the saved record as the single-listing call gave it', async () => {
    const { base } = await downloaded();
    const r = await get(`${base}/listing/${uuid(1).toUpperCase()}`);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ opportunity_id: uuid(1), attachments: [{ file_name: 'Final_NOFO.pdf' }] });
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('is not found for an unknown id or before a download, and rejects anything that is not a UUID', async () => {
    const empty = await start();
    expect((await get(`${empty.base}/listing/${uuid(1)}`)).status).toBe(404);
    const { base } = await downloaded();
    expect((await get(`${base}/listing/${uuid(99)}`)).status).toBe(404);
    for (const id of ['%2e%2e%2fmanifest', 'open.jsonl', 'not-a-uuid', `${uuid(1)}x`]) {
      const r = await get(`${base}/listing/${id}`);
      expect(r.status, id).toBe(400);
      expect(r.body.code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('GET /file', () => {
  it('serves the saved listings as a download with a fixed name and type', async () => {
    const { base } = await downloaded();
    const r = await fetch(`${base}/file`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="open-listings.jsonl"');
    expect(r.headers.get('content-type')).toMatch(/x-ndjson/);
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    const lines = (await r.text()).trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).opportunity_id).toBe(uuid(1));
  });

  it('is not found before a download, and there is no route that takes a file name', async () => {
    const { base } = await start();
    expect((await get(`${base}/file`)).status).toBe(404);
    for (const name of ['paging', 'extract', '..', 'open.jsonl']) {
      expect((await get(`${base}/file/${name}`)).status, name).toBe(404);
    }
  });
});

describe('POST /cancel', () => {
  it('stops a running job and reports it cancelled', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    const { base } = await start({ hold });
    await post(`${base}/start`, {});
    expect((await post(`${base}/cancel`, {})).status).toBe(200);
    release();
    const done = await idle(base);
    expect(done.job.status).toBe('cancelled');
  });
});

describe('GET /listing-schema', () => {
  const attachment = { type: 'object', properties: { file_name: { type: 'string', description: 'The name' } } };
  const listing = { type: 'object', properties: { attachments: { type: 'array', items: attachment } } };
  const response = { type: 'object', properties: { data: listing } };
  const openapi = {
    info: { version: 'v1' },
    paths: { [LISTING_PATH]: { get: { responses: { '200': { content: { 'application/json': { schema: response } } } } } } },
    components: { schemas: {} },
  };

  it("returns the API's published schema of one listing, without needing a key, and keeps it for next time", async () => {
    let calls = 0;
    const { base } = await start({ configured: false, deps: { openapi: async () => (calls++, { openapi, source: 'https://api.example.test/openapi.json' }) } });
    const first = await get(`${base}/listing-schema`);
    expect(first.status).toBe(200);
    expect(first.body.data.apiVersion).toBe('v1');
    expect(first.body.data.fields.map((f: any) => f.path)).toEqual(['data', 'data.attachments', 'data.attachments[]', 'data.attachments[].file_name']);
    expect(first.body.data.jsonSchema.$schema).toMatch(/json-schema\.org/);
    await get(`${base}/listing-schema`);
    expect(calls).toBe(1);
  });

  it('answers with a generic message, not the cause, when the schema cannot be read', async () => {
    const { base } = await start({ deps: { openapi: async () => { throw new ApiSchemaError('HTTP 500 from https://api.example.test/openapi.json?token=SECRET'); } } });
    const r = await get(`${base}/listing-schema`);
    expect(r.status).toBe(502);
    expect(r.body.code).toBe('API_ERROR');
    expect(r.body.retryable).toBe(true);
    expect(JSON.stringify(r.body)).not.toMatch(/SECRET|token|HTTP 500/);
  });
});
