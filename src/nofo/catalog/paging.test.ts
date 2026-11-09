import { describe, expect, it } from 'vitest';
import type { OpportunitySearchSource } from '../simpler/source.js';
import type { SearchRequestBody, SearchResult } from '../simpler/search.js';
import { CatalogCancelled } from './files.js';
import { listOpenIds } from './paging.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const items = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ opportunity_id: uuid(from + i), opportunity_status: 'posted' }));

function source(pages: unknown[][], total: number | null, bodies: SearchRequestBody[] = []): OpportunitySearchSource {
  return {
    async searchOpportunities(body: SearchRequestBody): Promise<SearchResult> {
      bodies.push(body);
      const data = pages[body.pagination.page_offset - 1] ?? [];
      return { candidates: [], totalRecords: total, skipped: 0, raw: { data } };
    },
  };
}

const noWait = async () => undefined;

describe('listOpenIds', () => {
  it('asks for open and forecasted listings only, page by page, and collects the ids', async () => {
    const bodies: SearchRequestBody[] = [];
    const result = await listOpenIds(source([items(1, 3), items(4, 5)], 5, bodies), { statuses: ['posted', 'forecasted'], pageSize: 3, sleep: noWait });
    expect(bodies.map((b) => b.pagination.page_offset)).toEqual([1, 2]);
    expect(bodies[0].filters).toEqual({ opportunity_status: { one_of: ['posted', 'forecasted'] } });
    expect(bodies[0].pagination).toMatchObject({ page_size: 3, sort_order: [{ order_by: 'post_date', sort_direction: 'descending' }] });
    expect(result).toMatchObject({ pages: 2, totalRecordsFirst: 5, totalRecordsLast: 5, duplicates: 0, invalid: 0 });
    expect(result.ids).toEqual([1, 2, 3, 4, 5].map(uuid));
  });

  it('stops at the total the API reported without asking for an empty page', async () => {
    const bodies: SearchRequestBody[] = [];
    await listOpenIds(source([items(1, 2), items(3, 4)], 4, bodies), { statuses: ['posted'], pageSize: 2, sleep: noWait });
    expect(bodies).toHaveLength(2);
  });

  it('drops repeated listings and items with no usable id, and counts them', async () => {
    const result = await listOpenIds(source([[...items(1, 2), { opportunity_id: 'nope' }, ...items(1, 1)], items(3, 3)], null, []), { statuses: ['posted'], pageSize: 4, sleep: noWait });
    expect(result).toMatchObject({ duplicates: 1, invalid: 1, pages: 2 });
    expect(result.ids).toEqual([1, 2, 3].map(uuid));
  });

  it('lower-cases ids', async () => {
    const upper = [{ opportunity_id: uuid(1).replace('4000', '4ABC'.toUpperCase()) }];
    const result = await listOpenIds(source([upper], 1), { statuses: ['posted'], sleep: noWait });
    expect(result.ids[0]).toBe(result.ids[0].toLowerCase());
  });

  it('waits between pages, and stops at the page limit', async () => {
    const waits: number[] = [];
    const endless: OpportunitySearchSource = {
      async searchOpportunities(body) {
        const n = body.pagination.page_offset;
        return { candidates: [], totalRecords: null, skipped: 0, raw: { data: items(n * 10, n * 10 + 1) } };
      },
    };
    const result = await listOpenIds(endless, { statuses: ['posted'], pageSize: 2, maxPages: 3, delayMs: 250, sleep: async (ms) => void waits.push(ms) });
    expect(result.pages).toBe(3);
    expect(waits).toEqual([250, 250, 250]);
  });

  it('fails when a page fails, and is cancelled before the next request', async () => {
    const failing: OpportunitySearchSource = {
      async searchOpportunities(body) {
        if (body.pagination.page_offset === 2) throw new Error('boom');
        return { candidates: [], totalRecords: 4, skipped: 0, raw: { data: items(1, 2) } };
      },
    };
    await expect(listOpenIds(failing, { statuses: ['posted'], pageSize: 2, sleep: noWait })).rejects.toThrow('boom');
    const controller = new AbortController();
    controller.abort();
    await expect(listOpenIds(source([items(1, 2)], 2), { statuses: ['posted'], pageSize: 2, signal: controller.signal })).rejects.toBeInstanceOf(CatalogCancelled);
  });

  it('reports a response without a result list as a failure', async () => {
    const odd: OpportunitySearchSource = { async searchOpportunities() { return { candidates: [], totalRecords: 1, skipped: 0, raw: { nope: true } }; } };
    await expect(listOpenIds(odd, { statuses: ['posted'] })).rejects.toThrow(/no list/);
  });
});
