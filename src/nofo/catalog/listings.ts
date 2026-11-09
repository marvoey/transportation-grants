import { z } from 'zod';
import { UUID_PATTERN } from '../schemas.js';

/**
 * A compact row per saved listing, for the table on the Grants data page. The full record is read from the saved file
 * only when someone opens one (see CatalogStore.find), so the table never holds every listing in memory.
 */

export interface ListingRow {
  id: string;
  number: string | null;
  title: string | null;
  agency: string | null;
  status: string;
  closeDate: string | null;
  /** Documents the API lists on the listing. */
  documentCount: number;
  /** Some document's name or description mentions NOFO or "notice of funding" (a name match, not a document type). */
  mentionsNofo: boolean;
  /** The listing has at least one application window. */
  hasCompetition: boolean;
  /** The document file names, so the table can show what is attached. Capped. */
  documentNames: string[];
}

/**
 * "NOFO" as its own word, where digits, underscores and hyphens count as separators (so `Final_WCPP_NOFO_HAD-26.pdf`
 * matches and `nofolder.pdf` does not), or the words "notice of funding". The API has no document-type field, so a
 * NOFO can only be recognised by what the file is called.
 */
export const NOFO_NAME = /(?:^|[^a-z])nofo(?:[^a-z]|$)|notice[\s_-]+of[\s_-]+funding/i;
const MAX_NAMES = 5;

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** One table row from one saved record, or null when the record has no usable ID or status. */
export function toRow(record: unknown): ListingRow | null {
  if (!isObject(record)) return null;
  const id = text(record.opportunity_id)?.toLowerCase() ?? '';
  const status = text(record.opportunity_status);
  if (!UUID_PATTERN.test(id) || !status) return null;
  const attachments = Array.isArray(record.attachments) ? record.attachments.filter(isObject) : [];
  const summary = isObject(record.summary) ? record.summary : {};
  return {
    id,
    number: text(record.opportunity_number),
    title: text(record.opportunity_title),
    agency: (text(record.agency_name) ?? '').trim() || null,
    status,
    closeDate: text(summary.close_date),
    documentCount: attachments.length,
    mentionsNofo: attachments.some((a) => NOFO_NAME.test(text(a.file_name) ?? '') || NOFO_NAME.test(text(a.file_description) ?? '')),
    hasCompetition: Array.isArray(record.competitions) && record.competitions.length > 0,
    documentNames: attachments.map((a) => text(a.file_name) ?? '').filter(Boolean).slice(0, MAX_NAMES),
  };
}

export const ListingsQuerySchema = z
  .object({
    hasDocuments: z.enum(['yes', 'no']).optional(),
    mentionsNofo: z.enum(['yes', 'no']).optional(),
    status: z.enum(['posted', 'forecasted']).optional(),
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
  })
  .strict();
export type ListingsQuery = z.infer<typeof ListingsQuerySchema>;

export const LISTINGS_PAGE_SIZE = 50;

export interface ListingsPage {
  /** Rows matching the filters, in the order saved. */
  total: number;
  /** All saved listings, before filtering. */
  of: number;
  page: number;
  pageSize: number;
  rows: ListingRow[];
}

export function queryRows(all: readonly ListingRow[], query: ListingsQuery): ListingsPage {
  const needle = query.q?.toLowerCase();
  const matches = all.filter((row) => {
    if (query.hasDocuments === 'yes' && row.documentCount === 0) return false;
    if (query.hasDocuments === 'no' && row.documentCount > 0) return false;
    if (query.mentionsNofo === 'yes' && !row.mentionsNofo) return false;
    if (query.mentionsNofo === 'no' && row.mentionsNofo) return false;
    if (query.status && row.status !== query.status) return false;
    if (needle && ![row.title, row.number, row.agency].some((v) => v?.toLowerCase().includes(needle))) return false;
    return true;
  });
  const start = (query.page - 1) * LISTINGS_PAGE_SIZE;
  return { total: matches.length, of: all.length, page: query.page, pageSize: LISTINGS_PAGE_SIZE, rows: matches.slice(start, start + LISTINGS_PAGE_SIZE) };
}
