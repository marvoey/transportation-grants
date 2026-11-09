import { describe, expect, it } from 'vitest';
import { ListingsQuerySchema, LISTINGS_PAGE_SIZE, queryRows, toRow, type ListingRow } from './listings.js';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('toRow', () => {
  it('summarizes a record: documents, a NOFO-like name and application windows', () => {
    const row = toRow({
      opportunity_id: uuid(1).toUpperCase(),
      opportunity_number: 'HQ-1',
      opportunity_title: 'Bridges',
      agency_name: '  Dept A ',
      opportunity_status: 'posted',
      summary: { close_date: '2026-12-01' },
      attachments: [{ file_name: 'a.pdf', file_description: 'Final FY 26 NOFO' }, { file_name: 'form.docx' }],
      competitions: [{ competition_id: 'c' }],
    });
    expect(row).toEqual({
      id: uuid(1),
      number: 'HQ-1',
      title: 'Bridges',
      agency: 'Dept A',
      status: 'posted',
      closeDate: '2026-12-01',
      documentCount: 2,
      mentionsNofo: true,
      hasCompetition: true,
      documentNames: ['a.pdf', 'form.docx'],
    });
  });

  it('matches "notice of funding" and NOFO as a word (underscores and digits separate), not words that merely contain it', () => {
    const named = (file_name: string) => toRow({ opportunity_id: uuid(1), opportunity_status: 'posted', attachments: [{ file_name }] })!.mentionsNofo;
    expect(named('Notice of Funding Opportunity.pdf')).toBe(true);
    expect(named('Final_WCPP_NOFO_HAD-260512-001.pdf')).toBe(true);
    expect(named('FY26_NOFO_final.pdf')).toBe(true);
    expect(named('Notice_of_Funding.pdf')).toBe(true);
    expect(named('FY26 NOFO final.pdf')).toBe(true);
    expect(named('nofolder.pdf')).toBe(false);
    expect(named('Application template.docx')).toBe(false);
  });

  it('gives zero documents when the list is missing, and null for an unusable record', () => {
    expect(toRow({ opportunity_id: uuid(1), opportunity_status: 'forecasted' })).toMatchObject({ documentCount: 0, mentionsNofo: false, hasCompetition: false, documentNames: [] });
    expect(toRow({ opportunity_id: 'nope', opportunity_status: 'posted' })).toBeNull();
    expect(toRow({ opportunity_id: uuid(1) })).toBeNull();
    expect(toRow(null)).toBeNull();
  });

  it('caps the document names', () => {
    const attachments = Array.from({ length: 12 }, (_, i) => ({ file_name: `f${i}.pdf` }));
    expect(toRow({ opportunity_id: uuid(1), opportunity_status: 'posted', attachments })!.documentNames).toHaveLength(5);
  });
});

const row = (n: number, over: Partial<ListingRow> = {}): ListingRow => ({
  id: uuid(n), number: 'N' + n, title: 'Title ' + n, agency: 'Agency', status: 'posted', closeDate: null, documentCount: 0, mentionsNofo: false, hasCompetition: false, documentNames: [], ...over,
});

describe('queryRows', () => {
  const all = [row(1, { documentCount: 2, mentionsNofo: true }), row(2), row(3, { documentCount: 1, status: 'forecasted', title: 'Rail crossing' })];
  const q = (input: Record<string, unknown> = {}) => ListingsQuerySchema.parse(input);

  it('filters on documents, NOFO-like names, status and search words, and reports the totals', () => {
    expect(queryRows(all, q()).total).toBe(3);
    expect(queryRows(all, q({ hasDocuments: 'yes' })).rows.map((r) => r.id)).toEqual([uuid(1), uuid(3)]);
    expect(queryRows(all, q({ hasDocuments: 'no' })).rows.map((r) => r.id)).toEqual([uuid(2)]);
    expect(queryRows(all, q({ mentionsNofo: 'yes' })).rows.map((r) => r.id)).toEqual([uuid(1)]);
    expect(queryRows(all, q({ status: 'forecasted' })).rows.map((r) => r.id)).toEqual([uuid(3)]);
    expect(queryRows(all, q({ q: 'RAIL' })).rows.map((r) => r.id)).toEqual([uuid(3)]);
    expect(queryRows(all, q({ q: 'n2' })).rows.map((r) => r.id)).toEqual([uuid(2)]);
    expect(queryRows(all, q({ hasDocuments: 'yes' }))).toMatchObject({ total: 2, of: 3, page: 1, pageSize: LISTINGS_PAGE_SIZE });
  });

  it('pages the matches', () => {
    const many = Array.from({ length: 120 }, (_, i) => row(i + 1));
    expect(queryRows(many, q()).rows).toHaveLength(50);
    expect(queryRows(many, q({ page: 3 })).rows.map((r) => r.id)).toEqual(many.slice(100, 120).map((r) => r.id));
    expect(queryRows(many, q({ page: 9 })).rows).toEqual([]);
  });

  it('rejects unknown filters and out-of-range values', () => {
    expect(ListingsQuerySchema.safeParse({ extra: 1 }).success).toBe(false);
    expect(ListingsQuerySchema.safeParse({ hasDocuments: 'maybe' }).success).toBe(false);
    expect(ListingsQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(ListingsQuerySchema.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
  });
});
