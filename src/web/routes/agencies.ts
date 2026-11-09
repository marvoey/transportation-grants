import { Router, Request, Response } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { getConfig } from '../../config/config.js';
import { GrantServerError } from '../../types/index.js';
import { buildAgencyReport, type AgencyReport } from '../../nofo/catalog/agency-report.js';
import { createSearchSource, isSearchConfigured } from '../../nofo/discovery/default-source.js';
import { SimplerApiError } from '../../nofo/simpler/client.js';
import { AGENCY_LIST_BODY, AGENCY_LIST_PATH } from '../../nofo/simpler/agencies.js';
import type { AgencyRawSource } from '../../nofo/simpler/source.js';
import { asyncHandler, successResponse } from '../middleware/error-handler.js';

/**
 * The Agencies page: makes the one call POST /v1/agencies/search and returns the response summarized, so the page can
 * explain it. The request is fixed (nothing from the browser reaches the API), the key stays on the server and is
 * never part of the answer, and errors are generic.
 */

export interface AgenciesRouterDeps {
  /** Where the agency list comes from. Default: built from the server's configuration. Tests inject a fake. */
  source?: AgencyRawSource;
  /** Whether the server has the Simpler key. Tests override it. */
  isConfigured?: () => boolean;
  now?: () => number;
  /** How long an answer is reused before the API is called again. */
  cacheMs?: number;
  limits?: { fetchPerWindow?: number; windowMs?: number };
}

/** What the page shows about the call itself. The key is described, never included. */
export interface AgenciesResponse {
  request: { method: 'POST'; url: string; headers: Array<{ name: string; value: string }>; body: unknown };
  response: { httpStatus: 200; bytes: number };
  fetchedAt: string;
  elapsedMs: number;
  /** True when this answer was kept from an earlier call and the API was not called again. */
  cached: boolean;
  report: AgencyReport;
}

const FetchSchema = z.object({ refresh: z.boolean().optional() }).strict();

export function createAgenciesRouter(deps: AgenciesRouterDeps = {}): Router {
  const router = Router();
  const windowMs = deps.limits?.windowMs ?? 60_000;
  const clock = deps.now ?? Date.now;
  const cacheMs = deps.cacheMs ?? 10 * 60 * 1000;
  const limiter = rateLimit({
    windowMs,
    limit: deps.limits?.fetchPerWindow ?? 6,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Please try again later.', code: 'RATE_LIMIT_EXCEEDED', retryable: true },
  });

  let source: AgencyRawSource | undefined = deps.source;
  const getSource = (): AgencyRawSource => (source ??= createSearchSource());
  const configured = (): boolean => (deps.isConfigured ?? isSearchConfigured)();

  let cached: { at: number; value: Omit<AgenciesResponse, 'cached'> } | null = null;
  let inFlight: Promise<Omit<AgenciesResponse, 'cached'>> | null = null;

  async function call(): Promise<Omit<AgenciesResponse, 'cached'>> {
    const started = clock();
    const json = await getSource().fetchAgencyListRaw();
    const elapsedMs = clock() - started;
    const report = buildAgencyReport(json);
    return {
      request: {
        method: 'POST',
        url: new URL(AGENCY_LIST_PATH, getConfig().simpler.baseUrl).toString(),
        // The value is a description: the real key is never sent to the browser.
        headers: [
          { name: 'X-API-Key', value: '(the key from the server\'s .env file; never shown)' },
          { name: 'Accept', value: 'application/json' },
          { name: 'Content-Type', value: 'application/json' },
        ],
        body: AGENCY_LIST_BODY,
      },
      response: { httpStatus: 200, bytes: Buffer.byteLength(JSON.stringify(json)) },
      fetchedAt: new Date(clock()).toISOString(),
      elapsedMs,
      report,
    };
  }

  router.post(
    '/fetch',
    limiter,
    asyncHandler(async (req: Request, res: Response) => {
      const input = FetchSchema.safeParse(req.body ?? {});
      if (!input.success) throw new GrantServerError('VALIDATION_ERROR', 'The request is not valid.', false);
      if (!configured()) throw new GrantServerError('MISSING_CONFIG', 'Calling the API needs SIMPLER_GRANTS_API_KEY to be set on the server.', false);

      res.set('Cache-Control', 'no-store');
      if (!input.data.refresh && cached && clock() - cached.at < cacheMs) {
        res.json(successResponse({ ...cached.value, cached: true } satisfies AgenciesResponse));
        return;
      }
      // Two people clicking at once share one call to the API.
      inFlight ??= call().finally(() => {
        inFlight = null;
      });
      try {
        const value = await inFlight;
        cached = { at: clock(), value };
        res.json(successResponse({ ...value, cached: false } satisfies AgenciesResponse));
      } catch (error) {
        if (error instanceof SimplerApiError) {
          if (error.kind === 'config') throw new GrantServerError('MISSING_CONFIG', 'Calling the API needs SIMPLER_GRANTS_API_KEY to be set on the server.', false);
          throw new GrantServerError('API_ERROR', 'Simpler.Grants.gov could not be reached or refused the request. Please try again in a moment.', true);
        }
        throw error;
      }
    })
  );

  return router;
}
