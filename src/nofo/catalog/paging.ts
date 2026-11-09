import { UUID_PATTERN } from '../schemas.js';
import type { OpportunitySearchSource } from '../simpler/source.js';
import { CatalogCancelled } from './files.js';

/**
 * Pages through the search API for every open and forecasted listing and collects the opportunity IDs. A search hit
 * has no documents, so the IDs are only the list of what to ask for: each listing is then fetched on its own
 * (see detail.ts). The search is live, so the list is current to the minute.
 */

export interface PagingOptions {
  statuses: Array<'posted' | 'forecasted'>;
  /** Listings per request. The client rejects a response over 5 MB; a listing is about 5 KB, so 250 is safe. */
  pageSize?: number;
  /** Wait between requests, to be gentle on a public service. */
  delayMs?: number;
  /** A safety stop in case the API keeps returning pages. */
  maxPages?: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (pagesDone: number, totalPages: number | null, ids: number) => void;
}

export interface PagingResult {
  /** Unique, lower-cased opportunity IDs, in the order the search returned them. */
  ids: string[];
  pages: number;
  pageSize: number;
  /** The API's own count on the first and on the last page. They differ if listings changed while paging. */
  totalRecordsFirst: number | null;
  totalRecordsLast: number | null;
  duplicates: number;
  /** Items that had no usable ID. */
  invalid: number;
}

export async function listOpenIds(source: OpportunitySearchSource, options: PagingOptions): Promise<PagingResult> {
  const pageSize = options.pageSize ?? 250;
  const delayMs = options.delayMs ?? 1000;
  const maxPages = options.maxPages ?? 100;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const seen = new Set<string>();
  const ids: string[] = [];
  let pages = 0;
  let duplicates = 0;
  let invalid = 0;
  let totalFirst: number | null = null;
  let totalLast: number | null = null;
  let totalPages: number | null = null;

  for (let page = 1; page <= maxPages; page++) {
    if (options.signal?.aborted) throw new CatalogCancelled();
    const result = await source.searchOpportunities({
      filters: { opportunity_status: { one_of: options.statuses } },
      pagination: { page_offset: page, page_size: pageSize, sort_order: [{ order_by: 'post_date', sort_direction: 'descending' }] },
    });
    const items = (result.raw as { data?: unknown } | null)?.data;
    if (!Array.isArray(items)) throw new Error('The search response had no list of results.');
    pages += 1;
    if (page === 1) {
      totalFirst = result.totalRecords;
      totalPages = result.totalRecords === null ? null : Math.max(1, Math.ceil(result.totalRecords / pageSize));
    }
    totalLast = result.totalRecords;

    for (const item of items) {
      const id = typeof (item as { opportunity_id?: unknown } | null)?.opportunity_id === 'string' ? (item as { opportunity_id: string }).opportunity_id.toLowerCase() : '';
      if (!UUID_PATTERN.test(id)) {
        invalid += 1;
        continue;
      }
      if (seen.has(id)) {
        duplicates += 1;
        continue;
      }
      seen.add(id);
      ids.push(id);
    }
    options.onProgress?.(pages, totalPages, ids.length);

    // A short page is the last one. So is a page that brings the count up to the total the API reported.
    if (items.length < pageSize) break;
    if (totalLast !== null && ids.length + duplicates + invalid >= totalLast) break;
    await sleep(delayMs);
  }
  return { ids, pages, pageSize, totalRecordsFirst: totalFirst, totalRecordsLast: totalLast, duplicates, invalid };
}
