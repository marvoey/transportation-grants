import { promises as fs } from 'fs';
import { logger } from '../../config/config.js';
import { SimplerApiError } from '../simpler/client.js';
import type { OpportunityDetailSource, OpportunitySearchSource } from '../simpler/source.js';
import { DetailJobError, fetchListings } from './detail.js';
import { CatalogCancelled } from './files.js';
import { listOpenIds } from './paging.js';
import type { CatalogStore, Manifest } from './store.js';

/**
 * Runs the download for the Grants data page, in the background, one job at a time, and reports progress in plain
 * language. The job has two stages: (1) page the search API for the IDs of every open and forecasted listing, then
 * (2) fetch each listing on its own, because only that call returns the documents and application windows.
 *
 * State is in memory (a restart forgets a running job; what was saved on disk is always re-read).
 *
 * The app has no login and a download calls a public service with the operator's key, so a job refuses to start
 * while another runs and for a while after the last one started.
 */

export type JobStatus = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';

export interface JobState {
  status: JobStatus;
  /** Plain-language line for the screen, written by code. */
  message: string;
  /** What is being measured now: search pages, then listings. */
  unit: 'pages' | 'listings' | null;
  done: number;
  total: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Safe to show. Never contains keys, headers or response content. */
  error: string | null;
}

export interface CatalogState {
  running: boolean;
  job: JobState;
  manifest: Manifest | null;
}

export class CatalogError extends Error {
  constructor(
    message: string,
    /** BUSY and TOO_SOON -> 429. */
    public readonly code: 'BUSY' | 'TOO_SOON'
  ) {
    super(message);
    this.name = 'CatalogError';
  }
}

export interface CatalogSources {
  search: OpportunitySearchSource;
  detail: OpportunityDetailSource;
}

export interface CatalogManagerDeps {
  store: () => CatalogStore;
  sources: () => CatalogSources;
  /** Wait after a job starts before another may start. */
  minIntervalMs: number;
  /** Wait between requests (search pages and single listings). */
  requestDelayMs: number;
  /** One saved listing may not be larger than this. */
  maxRecordBytes: number;
  /** The saved file may not be larger than this. */
  maxTotalBytes: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

const OPEN_STATUSES = ['posted', 'forecasted'] as const;

const MESSAGES = {
  idle: 'Not downloaded yet.',
  paging: 'Asking Simpler.Grants.gov which listings are open or forecasted…',
  fetching: 'Fetching each listing on its own, because only that call includes its documents. This takes a while.',
  done: 'Done.',
  cancelled: 'Cancelled. Nothing was changed: the earlier download, if any, is still there.',
  generic: 'The download failed. Please try again in a few minutes.',
  tooManyFailures: 'Too many listings could not be fetched, so nothing was saved. The earlier download, if any, is still there.',
  tooLarge: 'The listings are larger than the limit set for this app, so nothing was saved.',
  rateLimited: 'Simpler.Grants.gov is limiting requests right now, so the download was stopped and nothing was saved. Try again later.',
} as const;

function fresh(): JobState {
  return { status: 'idle', message: MESSAGES.idle, unit: null, done: 0, total: null, startedAt: null, finishedAt: null, error: null };
}

export class CatalogManager {
  private job: JobState = fresh();
  private running = false;
  private abort: AbortController | null = null;
  private lastStartMs = 0;

  constructor(private readonly deps: CatalogManagerDeps) {}

  private now(): Date {
    return (this.deps.now ?? (() => new Date()))();
  }

  async state(): Promise<CatalogState> {
    return { running: this.running, job: { ...this.job }, manifest: await this.deps.store().manifest('listings') };
  }

  /** Starts the download. Throws CatalogError when it must refuse. */
  async start(): Promise<CatalogState> {
    if (this.running) throw new CatalogError('A download is already running. Wait for it to finish, or cancel it.', 'BUSY');
    const waitMs = this.lastStartMs + this.deps.minIntervalMs - this.now().getTime();
    if (this.lastStartMs > 0 && waitMs > 0) {
      throw new CatalogError(`A download was started a moment ago. Please wait ${Math.ceil(waitMs / 1000)} seconds before starting another.`, 'TOO_SOON');
    }
    this.running = true;
    this.lastStartMs = this.now().getTime();
    this.abort = new AbortController();
    this.job = { ...fresh(), status: 'running', message: MESSAGES.paging, startedAt: this.now().toISOString() };
    void this.runJob(this.abort.signal);
    return this.state();
  }

  cancel(): void {
    this.abort?.abort();
  }

  private async runJob(signal: AbortSignal): Promise<void> {
    const job = this.job;
    try {
      await this.run(job, signal);
      this.finish(job, 'done', MESSAGES.done, null);
    } catch (error) {
      if (error instanceof CatalogCancelled || signal.aborted) {
        this.finish(job, 'cancelled', MESSAGES.cancelled, null);
      } else {
        const message = this.describe(error);
        logger.error(`Catalog download failed: ${error instanceof Error ? error.name : 'error'}`);
        this.finish(job, 'failed', message, message);
      }
    } finally {
      this.running = false;
      this.abort = null;
    }
  }

  private finish(job: JobState, status: JobStatus, message: string, error: string | null): void {
    job.status = status;
    job.message = message;
    job.error = error;
    job.finishedAt = this.now().toISOString();
  }

  /** Safe, plain text for an error. Never the error's own message unless it comes from the Simpler client (which has none of the key or the body). */
  private describe(error: unknown): string {
    if (error instanceof DetailJobError) return error.reason === 'too_large' ? MESSAGES.tooLarge : MESSAGES.tooManyFailures;
    if (error instanceof CatalogError) return error.message;
    if (error instanceof SimplerApiError) {
      if (error.kind === 'config') return 'SIMPLER_GRANTS_API_KEY is not set on the server.';
      if (error.kind === 'rate_limited') return MESSAGES.rateLimited;
      return `Simpler.Grants.gov could not be reached or refused the request (${error.kind}).`;
    }
    return MESSAGES.generic;
  }

  private async run(job: JobState, signal: AbortSignal): Promise<void> {
    const store = this.deps.store();
    await store.clearTemp('listings');
    const startedAt = job.startedAt ?? this.now().toISOString();
    const { search, detail } = this.deps.sources();
    const sleep = this.deps.sleep;

    job.message = MESSAGES.paging;
    job.unit = 'pages';
    const found = await listOpenIds(search, {
      statuses: [...OPEN_STATUSES],
      delayMs: this.deps.requestDelayMs,
      signal,
      sleep,
      onProgress: (pages, totalPages) => {
        job.done = pages;
        job.total = totalPages;
      },
    });

    job.message = MESSAGES.fetching;
    job.unit = 'listings';
    job.done = 0;
    job.total = found.ids.length;
    const temp = await store.tempPath('listings', 'open');
    try {
      const result = await fetchListings(detail, found.ids, temp, {
        delayMs: this.deps.requestDelayMs,
        maxRecordBytes: this.deps.maxRecordBytes,
        maxTotalBytes: this.deps.maxTotalBytes,
        signal,
        sleep,
        onProgress: (done) => {
          job.done = done;
        },
      });
      // A cancel that arrived during the last request still counts: nothing is replaced.
      if (signal.aborted) throw new CatalogCancelled();
      await store.commit('listings', temp, {
        source: 'listings',
        startedAt,
        finishedAt: this.now().toISOString(),
        kept: result.kept,
        bytes: result.bytes,
        search: {
          pages: found.pages,
          pageSize: found.pageSize,
          totalRecordsFirst: found.totalRecordsFirst,
          totalRecordsLast: found.totalRecordsLast,
          duplicates: found.duplicates,
          invalid: found.invalid,
        },
        detail: { requested: found.ids.length, failed: result.failed, failedIdsSample: result.failedIdsSample, formsTrimmed: result.formsTrimmed },
      });
    } catch (error) {
      await fs.rm(temp, { force: true });
      throw error;
    }
  }
}
