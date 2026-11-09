import { Router, Request, Response } from 'express';
import { createReadStream, promises as fs } from 'fs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { getConfig } from '../../config/config.js';
import { GrantServerError } from '../../types/index.js';
import { ApiSchemaError, buildListingSchema, fetchOpenApi, type ApiListingSchema } from '../../nofo/catalog/api-schema.js';
import { createCatalogSources } from '../../nofo/catalog/default-source.js';
import { CatalogError, CatalogManager } from '../../nofo/catalog/manager.js';
import { ListingsQuerySchema, queryRows, toRow, type ListingRow, type ListingsPage } from '../../nofo/catalog/listings.js';
import { SchemaBuilder, type InferredSchema } from '../../nofo/catalog/schema.js';
import { StatsBuilder, type CatalogStats } from '../../nofo/catalog/stats.js';
import { CatalogStore, type Manifest } from '../../nofo/catalog/store.js';
import { UUID_PATTERN } from '../../nofo/schemas.js';
import { asyncHandler, successResponse } from '../middleware/error-handler.js';

/**
 * The Grants data page: download every open and forecasted listing from Simpler.Grants.gov, one single-listing call
 * each (the only call that returns the documents), and read statistics off what was saved.
 *
 * Nothing in a request ever reaches a path: the file route serves one fixed file, and a listing ID is only compared
 * with what is in that file. Errors are generic. The API key stays on the server.
 */

export interface CatalogRouterDeps {
  store?: CatalogStore;
  manager?: CatalogManager;
  /** Whether the server has the Simpler key. Tests override it. */
  isConfigured?: () => boolean;
  /** Today as YYYY-MM-DD, for the date checks in the statistics. Tests override it. */
  today?: () => string;
  /** The API's parsed OpenAPI document and where it came from. Default: fetched from the API host (no key). Tests override it. */
  openapi?: () => Promise<{ openapi: unknown; source: string }>;
  limits?: { startPerWindow?: number; readPerWindow?: number; filePerWindow?: number; windowMs?: number };
}

const StartSchema = z.object({}).strict();
const IdParamSchema = z.string().trim().toLowerCase().regex(UUID_PATTERN);

const NO_STORE = 'no-store';

function limiter(limit: number, windowMs: number, message: string) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: message, code: 'RATE_LIMIT_EXCEEDED', retryable: true },
  });
}

function translate(error: unknown): unknown {
  if (error instanceof CatalogError) {
    return new GrantServerError('RATE_LIMIT_EXCEEDED', error.message, true);
  }
  return error;
}

export interface ListingsStats {
  manifest: Manifest;
  stats: CatalogStats;
  /** The JSON Schema of a listing, inferred from the saved listings. */
  schema: InferredSchema;
  /** Lines in the saved file that could not be read as JSON. */
  unreadableLines: number;
}

export type CatalogStatsResponse = ListingsStats | null;

export function createCatalogRouter(deps: CatalogRouterDeps = {}): Router {
  const router = Router();
  const windowMs = deps.limits?.windowMs ?? 60_000;
  const startLimiter = limiter(deps.limits?.startPerWindow ?? 6, windowMs, 'Too many download requests. Please try again later.');
  const readLimiter = limiter(deps.limits?.readPerWindow ?? 120, windowMs, 'Too many requests. Please try again later.');
  const fileLimiter = limiter(deps.limits?.filePerWindow ?? 10, windowMs, 'Too many file downloads. Please try again later.');

  const store = (): CatalogStore => (deps.store ??= CatalogStore.fromConfig());
  const manager = (): CatalogManager =>
    (deps.manager ??= new CatalogManager({
      store,
      sources: () => createCatalogSources(),
      minIntervalMs: parseInt(process.env.CATALOG_MIN_INTERVAL_MS || '120000', 10),
      requestDelayMs: parseInt(process.env.CATALOG_REQUEST_DELAY_MS || '1000', 10),
      maxRecordBytes: parseInt(process.env.CATALOG_MAX_RECORD_BYTES || String(1024 * 1024), 10),
      maxTotalBytes: parseInt(process.env.CATALOG_MAX_BYTES || String(256 * 1024 * 1024), 10),
    }));
  const configured = (): boolean => (deps.isConfigured ?? (() => Boolean(getConfig().simpler.apiKey)))();
  const today = (): string => (deps.today ?? (() => new Date().toISOString().slice(0, 10)))();

  // The API's published schema changes rarely: keep it for an hour.
  let listingSchema: { at: number; value: ApiListingSchema } | null = null;
  async function publishedListingSchema(): Promise<ApiListingSchema> {
    if (listingSchema && Date.now() - listingSchema.at < 3_600_000) return listingSchema.value;
    const { openapi, source } = await (deps.openapi ?? (() => fetchOpenApi({ baseUrl: getConfig().simpler.baseUrl })))();
    const value = buildListingSchema(openapi, source);
    listingSchema = { at: Date.now(), value };
    return value;
  }

  // Statistics and the table rows are recomputed only when a download finished since the last time.
  let cache: { key: string; value: ListingsStats; rows: ListingRow[] } | null = null;
  async function load(): Promise<{ value: ListingsStats; rows: ListingRow[] } | null> {
    const manifest = await store().manifest('listings');
    if (!manifest) return null;
    const key = `${manifest.finishedAt}|${today()}`;
    if (cache?.key === key) return cache;
    const builder = new StatsBuilder(today());
    const schema = new SchemaBuilder();
    const rows: ListingRow[] = [];
    let unreadableLines = 0;
    for await (const record of store().records('listings')) {
      if (record === null) unreadableLines += 1;
      else {
        builder.add(record);
        schema.add(record);
        const row = toRow(record);
        if (row) rows.push(row);
      }
    }
    cache = { key, value: { manifest, stats: builder.result(), schema: schema.result(), unreadableLines }, rows };
    return cache;
  }

  router.post(
    '/start',
    startLimiter,
    asyncHandler(async (req: Request, res: Response) => {
      const input = StartSchema.safeParse(req.body);
      if (!input.success) throw new GrantServerError('VALIDATION_ERROR', 'The request is not valid.', false);
      if (!configured()) {
        throw new GrantServerError('MISSING_CONFIG', 'Downloading needs SIMPLER_GRANTS_API_KEY to be set on the server.', false);
      }
      const state = await manager().start().catch((e) => { throw translate(e); });
      res.set('Cache-Control', NO_STORE);
      res.json(successResponse(state));
    })
  );

  router.post(
    '/cancel',
    startLimiter,
    asyncHandler(async (_req: Request, res: Response) => {
      manager().cancel();
      res.set('Cache-Control', NO_STORE);
      res.json(successResponse(await manager().state()));
    })
  );

  router.get(
    '/status',
    readLimiter,
    asyncHandler(async (_req: Request, res: Response) => {
      res.set('Cache-Control', NO_STORE);
      res.json(successResponse({ ...(await manager().state()), configured: configured() }));
    })
  );

  router.get(
    '/stats',
    readLimiter,
    asyncHandler(async (_req: Request, res: Response) => {
      const body: CatalogStatsResponse = (await load())?.value ?? null;
      res.set('Cache-Control', NO_STORE);
      res.json(successResponse(body));
    })
  );

  router.get(
    '/listings',
    readLimiter,
    asyncHandler(async (req: Request, res: Response) => {
      const query = ListingsQuerySchema.safeParse(req.query);
      if (!query.success) throw new GrantServerError('VALIDATION_ERROR', 'The request is not valid.', false);
      const loaded = await load();
      const body: ListingsPage = queryRows(loaded?.rows ?? [], query.data);
      res.set('Cache-Control', NO_STORE);
      res.json(successResponse(body));
    })
  );

  router.get(
    '/listing/:id',
    readLimiter,
    asyncHandler(async (req: Request, res: Response) => {
      const id = IdParamSchema.safeParse(req.params.id);
      if (!id.success) throw new GrantServerError('VALIDATION_ERROR', 'The request is not valid.', false);
      if (!(await store().manifest('listings'))) throw new GrantServerError('NOT_FOUND', 'Nothing has been downloaded yet.', false);
      const record = await store().find('listings', id.data);
      if (!record) throw new GrantServerError('NOT_FOUND', 'Listing not found.', false);
      res.set('Cache-Control', NO_STORE);
      res.json(successResponse(record));
    })
  );

  router.get(
    '/listing-schema',
    readLimiter,
    asyncHandler(async (_req: Request, res: Response) => {
      const schema = await publishedListingSchema().catch((e) => {
        if (e instanceof ApiSchemaError) throw new GrantServerError('API_ERROR', "The API's published schema could not be read. Please try again in a moment.", true);
        throw e;
      });
      res.set('Cache-Control', NO_STORE);
      res.json(successResponse(schema));
    })
  );

  router.get(
    '/file',
    fileLimiter,
    asyncHandler(async (_req: Request, res: Response) => {
      const manifest = await store().manifest('listings');
      if (!manifest) throw new GrantServerError('NOT_FOUND', 'Nothing has been downloaded yet.', false);
      const path = store().dataPath('listings');
      const size = (await fs.stat(path)).size;
      // A fixed name and type: the data is listings, never a page, and is not sniffed.
      res.set({
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Length': String(size),
        'Content-Disposition': 'attachment; filename="open-listings.jsonl"',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Cache-Control': NO_STORE,
      });
      createReadStream(path).on('error', () => res.destroy()).pipe(res);
    })
  );

  return router;
}
