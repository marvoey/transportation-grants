import { describe, expect, it } from 'vitest';
import { computeStats } from './stats.js';

const rec = (over: Record<string, unknown> = {}, summary: Record<string, unknown> = {}) => ({
  opportunity_id: Math.random().toString(16).slice(2),
  opportunity_title: 'Title ' + Math.random(),
  opportunity_status: 'posted',
  category: 'discretionary',
  agency_code: 'AAA-ONE',
  agency_name: 'Agency One',
  top_level_agency_code: 'AAA',
  top_level_agency_name: 'Department A ',
  purpose_statement: null,
  tagline: null,
  summary: {
    summary_description: 'Plain text.',
    close_date: '2026-12-01',
    post_date: '2026-10-05',
    applicant_types: ['state_governments'],
    funding_categories: ['transportation'],
    funding_instruments: ['grant'],
    award_ceiling: 100,
    award_floor: 10,
    is_cost_sharing: false,
    ...summary,
  },
  ...over,
});

const find = (stats: ReturnType<typeof computeStats>, id: string) => stats.findings.find((f) => f.id === id)!;

describe('computeStats', () => {
  it('counts listings by status, agency and category, and trims agency names', () => {
    const stats = computeStats(
      [rec(), rec(), rec({ opportunity_status: 'forecasted' }), rec({ top_level_agency_code: 'BBB', top_level_agency_name: 'Dept B' })],
      '2026-11-07'
    );
    expect(stats.total).toBe(4);
    expect(stats.byStatus).toEqual([{ key: 'posted', count: 3 }, { key: 'forecasted', count: 1 }]);
    expect(stats.topLevelAgencies[0]).toEqual({ key: 'Department A (AAA)', count: 3 });
    expect(stats.distinctTopLevelAgencies).toBe(2);
    expect(find(stats, 'agency-name-untidy').count).toBe(3);
  });

  it('measures what the docs warn about: HTML, applicant type, money, dates', () => {
    const stats = computeStats(
      [
        rec({}, { summary_description: '<p>Hello &amp; welcome</p>' }),
        rec({}, { applicant_types: ['other'], award_ceiling: 0, close_date: null }),
        rec({}, { applicant_types: Array.from({ length: 15 }, (_, i) => 't' + i), award_ceiling: 5, award_floor: 50, close_date: '2099-01-01' }),
        rec({}, { applicant_types: ['unrestricted', 'other'], close_date: '2026-01-01' }),
        rec({}, { applicant_types: [], award_ceiling: null, is_cost_sharing: null }),
      ],
      '2026-11-07'
    );
    expect(find(stats, 'description-html')).toMatchObject({ count: 1, of: 5 });
    expect(find(stats, 'description-entities').count).toBe(1);
    expect(find(stats, 'applicant-only-other').count).toBe(2);
    expect(find(stats, 'applicant-everyone').count).toBe(1);
    expect(find(stats, 'applicant-none').count).toBe(1);
    expect(find(stats, 'ceiling-zero').count).toBe(1);
    expect(find(stats, 'ceiling-empty').count).toBe(1);
    expect(find(stats, 'ceiling-below-floor').count).toBe(1);
    expect(find(stats, 'cost-sharing-unknown').count).toBe(1);
    expect(find(stats, 'posted-no-close')).toMatchObject({ count: 1, of: 5 });
    expect(find(stats, 'close-placeholder').count).toBe(1);
    expect(find(stats, 'posted-close-passed').count).toBe(1);
    expect(stats.applicantTypeCounts).toMatchObject({ none: 1, onlyOtherOrUnrestricted: 2, nearlyEveryone: 1 });
  });

  it('summarizes money: filled, zero, and the spread of the values above zero', () => {
    const stats = computeStats([rec({}, { award_ceiling: 10 }), rec({}, { award_ceiling: 30 }), rec({}, { award_ceiling: 0 }), rec({}, { award_ceiling: null })], '2026-11-07');
    expect(stats.awardCeiling).toEqual({ filled: 3, zero: 1, min: 10, median: 20, max: 30 });
  });

  it('treats forecasts separately: no date, and close-date rules apply to open listings only', () => {
    const stats = computeStats(
      [
        rec({ opportunity_status: 'forecasted' }, { close_date: null, forecasted_close_date: null, forecasted_post_date: null, fiscal_year: 2027 }),
        rec({ opportunity_status: 'forecasted' }, { close_date: null, forecasted_post_date: '2027-01-01' }),
      ],
      '2026-11-07'
    );
    expect(find(stats, 'forecast-no-date')).toMatchObject({ count: 1, of: 2 });
    expect(find(stats, 'posted-no-close')).toMatchObject({ count: 0, of: 0 });
  });

  it('flags repeated titles and always-empty fields', () => {
    const stats = computeStats([rec({ opportunity_title: 'Same  Title' }), rec({ opportunity_title: 'same title' }), rec({ purpose_statement: 'x' })], '2026-11-07');
    expect(find(stats, 'title-repeated').count).toBe(1);
    expect(find(stats, 'purpose-empty')).toMatchObject({ count: 2, of: 3 });
    expect(find(stats, 'tagline-empty')).toMatchObject({ count: 3, of: 3 });
  });

  it('counts records it cannot use instead of dropping them silently, and carries no listing text', () => {
    const stats = computeStats([rec(), null, 'text', [], { opportunity_status: 'posted' }, { opportunity_id: 'x' }], '2026-11-07');
    expect(stats.total).toBe(1);
    expect(stats.unreadable).toBe(5);
    const json = JSON.stringify(computeStats([rec({}, { summary_description: 'SECRET DESCRIPTION', agency_contact_description: 'a@b.test' })], '2026-11-07'));
    expect(json).not.toContain('SECRET DESCRIPTION');
    expect(json).not.toContain('a@b.test');
  });

  it('handles an empty set without dividing by zero', () => {
    const stats = computeStats([], '2026-11-07');
    expect(stats.total).toBe(0);
    expect(stats.awardCeiling).toEqual({ filled: 0, zero: 0, min: null, median: null, max: null });
    expect(stats.findings.every((f) => Number.isFinite(f.count) && Number.isFinite(f.of))).toBe(true);
  });

  it('measures the documents: listings with any, by type, NOFO-like names and application windows', () => {
    const pdf = { file_name: 'Final_WCPP_NOFO_HAD-260512-001.pdf', file_description: 'Final FY 26 NOFO', mime_type: 'application/pdf' };
    const html = { file_name: 'faq.html', file_description: 'FAQ', mime_type: 'text/html; charset=UTF-8' };
    const stats = computeStats(
      [
        rec({ attachments: [pdf, html], competitions: [{ competition_id: 'c' }] }),
        rec({ attachments: [html] }),
        rec({ attachments: [] }),
        rec({ opportunity_status: 'forecasted', attachments: [] }),
        rec(), // no attachments list at all: not counted in the denominator
      ],
      '2026-11-07'
    );
    expect(stats.documents).toMatchObject({ withList: 4, withDocuments: 2, totalDocuments: 3, mentionsNofo: 1, withCompetition: 1 });
    expect(stats.documents.withDocumentsByStatus).toEqual([{ key: 'posted', count: 2 }]);
    expect(Object.fromEntries(stats.documents.byDeclaredType.map((r) => [r.key, r.count]))).toEqual({ 'application/pdf': 1, 'text/html': 2 });
    expect(find(stats, 'no-documents')).toMatchObject({ count: 2, of: 4 });
    expect(find(stats, 'nofo-name')).toMatchObject({ count: 3, of: 4 });
  });

  it('counts a document with no type as unknown, and carries no file names or descriptions', () => {
    const stats = computeStats([rec({ attachments: [{ file_name: 'SECRET-NAME.pdf', file_description: 'SECRET DESC' }, 'junk', null] })], '2026-11-07');
    expect(stats.documents.totalDocuments).toBe(1);
    expect(stats.documents.byDeclaredType).toEqual([{ key: 'unknown', count: 1 }]);
    expect(JSON.stringify(stats)).not.toMatch(/SECRET/);
  });
});
