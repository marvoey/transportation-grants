import express from 'express';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GrantServerError } from '../../types/index.js';
import { asyncHandler, errorHandler, successResponse } from './error-handler.js';

let server: Server | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  server?.close();
  server = undefined;
});

/** A tiny app wired the way createApp is: JSON body reading first, the error handler last. */
async function start(): Promise<string> {
  const app = express();
  app.use(express.json());
  app.post('/echo', (req, res) => res.json(successResponse(req.body)));
  app.get('/known', asyncHandler(async () => { throw new GrantServerError('NOT_FOUND', 'Nothing here.', false); }));
  app.get('/unknown', asyncHandler(async () => { throw new Error('secret detail'); }));
  app.use(errorHandler);
  server = app.listen(0);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('errorHandler', () => {
  it('answers a body that is not valid JSON with 400 and a fixed message that does not echo the body', async () => {
    const logged: unknown[][] = [];
    for (const level of ['warn', 'error', 'info'] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args));
    const base = await start();
    const res = await fetch(`${base}/echo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json with a private detail' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(logged), 'the raw body must not be logged').not.toContain('private detail');
    const body = await res.json();
    expect(body).toEqual({ success: false, error: 'The request is not valid.', code: 'VALIDATION_ERROR', retryable: false });
    expect(JSON.stringify(body)).not.toContain('private detail');
  });

  it('still passes valid JSON through', async () => {
    const base = await start();
    const res = await fetch(`${base}/echo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { a: 1 } });
  });

  it('maps the project error class to its status, and anything else to a generic 500 that hides the cause', async () => {
    const base = await start();
    const known = await fetch(`${base}/known`);
    expect(known.status).toBe(404);
    expect(await known.json()).toMatchObject({ code: 'NOT_FOUND', error: 'Nothing here.' });
    const unknown = await fetch(`${base}/unknown`);
    expect(unknown.status).toBe(500);
    const body = (await unknown.json()) as { code: string };
    expect(body.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });
});
