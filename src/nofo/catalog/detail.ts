import { createWriteStream } from 'fs';
import { once } from 'events';
import { SimplerApiError } from '../simpler/client.js';
import type { OpportunityDetailSource } from '../simpler/source.js';
import { CatalogCancelled, discardWrite } from './files.js';

/**
 * Fetches each listing on its own (GET /v1/opportunities/{id}) and writes it as one JSON line. This is the only call
 * that returns a listing's documents (`attachments`) and application windows (`competitions`): the search and the daily
 * file do not carry them.
 *
 * What is saved is the response exactly as the API sent it, except the machine-readable definitions of the application
 * forms (see FORM_BLOCKS). They can be very large and are not shown on a Simpler.Grants.gov listing page.
 */

/** Keys inside `competitions[].competition_forms[].form` that hold whole form definitions. */
export const FORM_BLOCKS = ['form_json_schema', 'form_ui_schema', 'form_rule_schema', 'json_to_xml_schema'] as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Returns a copy with the form definitions removed, and how many were removed. The input is not changed. */
export function trimForms(record: Record<string, unknown>): { record: Record<string, unknown>; trimmed: number } {
  if (!Array.isArray(record.competitions)) return { record, trimmed: 0 };
  let trimmed = 0;
  const competitions = record.competitions.map((competition: unknown) => {
    if (!isObject(competition) || !Array.isArray(competition.competition_forms)) return competition;
    const forms = competition.competition_forms.map((entry: unknown) => {
      if (!isObject(entry) || !isObject(entry.form)) return entry;
      const form = { ...entry.form };
      for (const key of FORM_BLOCKS) {
        if (key in form) {
          delete form[key];
          trimmed += 1;
        }
      }
      return { ...entry, form };
    });
    return { ...competition, competition_forms: forms };
  });
  return { record: { ...record, competitions }, trimmed };
}

export interface DetailOptions {
  /** Wait between requests, to be gentle on a public service. */
  delayMs?: number;
  /** A record larger than this is counted as failed and not saved. */
  maxRecordBytes: number;
  /** The whole file may not grow past this; the job fails and nothing is replaced. */
  maxTotalBytes: number;
  /** More failures than this share of the listings fails the job. */
  maxFailureShare?: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
}

export interface DetailResult {
  kept: number;
  bytes: number;
  failed: number;
  /** A few of the IDs that could not be fetched, to look at. */
  failedIdsSample: string[];
  formsTrimmed: number;
}

export class DetailJobError extends Error {
  constructor(
    public readonly reason: 'too_many_failures' | 'too_large',
    message: string
  ) {
    super(message);
    this.name = 'DetailJobError';
  }
}

const FAILED_SAMPLE = 50;
/** Errors that mean every further request would fail the same way: stop instead of trying them all. */
const FATAL_KINDS = new Set(['config', 'auth', 'rate_limited']);

export async function fetchListings(source: OpportunityDetailSource, ids: string[], destPath: string, options: DetailOptions): Promise<DetailResult> {
  const delayMs = options.delayMs ?? 1000;
  const maxFailureShare = options.maxFailureShare ?? 0.1;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const out = createWriteStream(destPath, { flags: 'w', mode: 0o600 });
  const failedWrite = new Promise<never>((_, reject) => out.once('error', reject));
  failedWrite.catch(() => undefined);

  let kept = 0;
  let bytes = 0;
  let failed = 0;
  let formsTrimmed = 0;
  const failedIdsSample: string[] = [];
  const fail = (id: string): void => {
    failed += 1;
    if (failedIdsSample.length < FAILED_SAMPLE) failedIdsSample.push(id);
  };

  try {
    for (let i = 0; i < ids.length; i++) {
      if (options.signal?.aborted) throw new CatalogCancelled();
      const id = ids[i];
      try {
        const raw = await source.getRawOpportunity(id);
        const { record, trimmed } = trimForms(raw);
        const line = JSON.stringify(record) + '\n';
        const size = Buffer.byteLength(line);
        if (size > options.maxRecordBytes) {
          fail(id);
        } else {
          if (bytes + size > options.maxTotalBytes) throw new DetailJobError('too_large', 'The saved listings would be larger than the limit set for this app.');
          bytes += size;
          kept += 1;
          formsTrimmed += trimmed;
          if (!out.write(line)) await Promise.race([once(out, 'drain'), failedWrite]);
        }
      } catch (error) {
        if (error instanceof CatalogCancelled || error instanceof DetailJobError) throw error;
        if (error instanceof SimplerApiError && FATAL_KINDS.has(error.kind)) throw error;
        // One listing that cannot be read (removed meanwhile, odd shape) is skipped and counted; the rest go on.
        fail(id);
      }
      options.onProgress?.(i + 1, ids.length);
      if (ids.length > 0 && failed > ids.length * maxFailureShare && failed > 5) {
        throw new DetailJobError('too_many_failures', 'Too many listings could not be fetched, so nothing was saved.');
      }
      if (i < ids.length - 1) await sleep(delayMs);
    }
    out.end();
    await Promise.race([once(out, 'finish'), failedWrite]);
  } catch (error) {
    await discardWrite(out, destPath);
    throw error;
  }
  return { kept, bytes, failed, failedIdsSample, formsTrimmed };
}
