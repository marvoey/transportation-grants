import express from 'express';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, describe, expect, it } from 'vitest';
import { SimplerApiError } from '../../nofo/simpler/client.js';
import type { AgencyRawSource } from '../../nofo/simpler/source.js';
import { errorHandler } from '../middleware/error-handler.js';
import { createAgenciesRouter, type AgenciesRouterDeps } from './agencies.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const KEY = 'SECRET-KEY-VALUE-123';
const LIST = {
  data: [
    { agency_code: 'DOT', agency_name: 'Department of Transportation', top_level_agency: null, opportunity_statuses: ['posted'], is_test_agency: false },
    { agency_code: 'DOT-FHWA', agency_name: 'DOT Federal Highway Administration', top_level_agency: { agency_code: 'DOT' }, opportunity_statuses: ['posted'], is_test_agency: false },
  ],
  pagination_info: { total_records: 2 },
};

async function start(options: { source?: AgencyRawSource; configured?: boolean; deps?: AgenciesRouterDeps } = {}) {
  let calls = 0;
  const source: AgencyRawSource = options.source ?? {
    async fetchAgencyListRaw() {
      calls += 1;
      return LIST;
    },
  };
  const app = express();
  app.use(express.json());
  app.use('/api/agencies', createAgenciesRouter({ source, isConfigured: () => options.configured !== false, ...options.deps }));
  app.use(errorHandler);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/agencies`, calls: () => calls };
}

const post = async (url: string, body: unknown = {}) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any, headers: r.headers };
};

describe('POST /fetch', () => {
  it('makes the call and returns what was sent and a summary of what came back', async () => {
    const { base, calls } = await start();
    const r = await post(`${base}/fetch`);
    expect(r.status).toBe(200);
    expect(calls()).toBe(1);
    const d = r.body.data;
    expect(d.request).toMatchObject({ method: 'POST', body: { pagination: { page_offset: 1, page_size: 5000 } } });
    expect(d.request.url).toMatch(/\/v1\/agencies\/search$/);
    expect(d.request.headers.map((h: any) => h.name)).toContain('X-API-Key');
    expect(d.report).toMatchObject({ returned: 2, usable: 2, topLevel: 1, subAgencies: 1, withOpenListings: 2 });
    expect(d.report.samples).toHaveLength(2);
    expect(d.cached).toBe(false);
    expect(d.response.bytes).toBeGreaterThan(0);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('never puts the key in the answer, even when the environment has one', async () => {
    const before = process.env.SIMPLER_GRANTS_API_KEY;
    process.env.SIMPLER_GRANTS_API_KEY = KEY;
    try {
      const { base } = await start();
      const r = await post(`${base}/fetch`);
      expect(JSON.stringify(r.body)).not.toContain(KEY);
    } finally {
      if (before === undefined) delete process.env.SIMPLER_GRANTS_API_KEY;
      else process.env.SIMPLER_GRANTS_API_KEY = before;
    }
  });

  it('reuses a recent answer instead of calling the API again, unless asked to refresh', async () => {
    let now = 1_000_000;
    const { base, calls } = await start({ deps: { now: () => now, cacheMs: 60_000 } });
    expect((await post(`${base}/fetch`)).body.data.cached).toBe(false);
    now += 30_000;
    expect((await post(`${base}/fetch`)).body.data.cached).toBe(true);
    expect(calls()).toBe(1);
    expect((await post(`${base}/fetch`, { refresh: true })).body.data.cached).toBe(false);
    expect(calls()).toBe(2);
    now += 120_000;
    expect((await post(`${base}/fetch`)).body.data.cached).toBe(false);
    expect(calls()).toBe(3);
  });

  it('shares one call between two requests that arrive together', async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let calls = 0;
    const { base } = await start({
      source: {
        async fetchAgencyListRaw() {
          calls += 1;
          await hold;
          return LIST;
        },
      },
    });
    const both = Promise.all([post(`${base}/fetch`), post(`${base}/fetch`)]);
    await new Promise((r) => setTimeout(r, 30));
    release();
    const [a, b] = await both;
    expect(calls).toBe(1);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
  });

  it('rejects a body that is not exactly the allowed shape', async () => {
    const { base } = await start();
    for (const body of [{ refresh: 'yes' }, { name: 'DOT' }, { url: 'https://evil.example.com' }]) {
      const r = await post(`${base}/fetch`, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.body.code).toBe('VALIDATION_ERROR');
    }
  });

  it('says so when the server has no key, and does not call the API', async () => {
    const { base, calls } = await start({ configured: false });
    const r = await post(`${base}/fetch`);
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('MISSING_CONFIG');
    expect(calls()).toBe(0);
  });

  it('answers with a generic message when the API fails, and does not keep the failure', async () => {
    let fail = true;
    const { base } = await start({
      source: {
        async fetchAgencyListRaw() {
          if (fail) throw new SimplerApiError('server', `HTTP 500 https://x.test/?key=${KEY} <html>boom</html>`, 500);
          return LIST;
        },
      },
    });
    const bad = await post(`${base}/fetch`);
    expect(bad.status).toBe(502);
    expect(bad.body.code).toBe('API_ERROR');
    expect(bad.body.retryable).toBe(true);
    expect(JSON.stringify(bad.body)).not.toMatch(/SECRET|boom|https:|HTTP 500/);
    fail = false;
    expect((await post(`${base}/fetch`)).status).toBe(200);
  });

  it('reports a response in an unexpected shape as a generic failure', async () => {
    const { base } = await start({ source: { async fetchAgencyListRaw() { return { nope: true }; } } });
    const r = await post(`${base}/fetch`);
    expect(r.status).toBe(502);
    expect(JSON.stringify(r.body)).not.toContain('nope');
  });

  it('limits how often the API can be called', async () => {
    const { base } = await start({ deps: { limits: { fetchPerWindow: 2 } } });
    expect((await post(`${base}/fetch`)).status).toBe(200);
    expect((await post(`${base}/fetch`)).status).toBe(200);
    expect((await post(`${base}/fetch`)).status).toBe(429);
  });
});
