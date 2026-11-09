import { describe, expect, it } from 'vitest';
import { describeFilters } from './applied-filters.js';
import { EMPTY_PROFILE, type ProjectProfile } from './schemas.js';

const ALL: ProjectProfile = {
  ...EMPTY_PROFILE,
  filters: {
    agencies: [{ value: { code: 'AAA-FHX', name: 'AAA Federal Example Administration', level: 'sub' }, quote: 'Federal Example Administration' }],
    fundingInstruments: [{ value: 'cooperative_agreement', quote: 'a cooperative agreement' }],
    applicantTypes: [{ value: 'county_governments', quote: 'a county' }],
    fundingCategories: [{ value: 'infrastructure_investment_and_jobs_act', quote: 'infrastructure law funding' }],
    costSharing: { value: false, quote: 'cannot provide a match' },
    postDate: { value: { withinDays: 30 }, quote: 'posted in the last 30 days' },
    closeDate: { value: { withinDays: 90, to: '2027-03-01' }, quote: 'closing in the next 90 days' },
    awardFloor: { value: { min: 1_000_000 }, quote: 'at least $1 million' },
    awardCeiling: { value: { max: 5_000_000 }, quote: 'up to $5 million' },
    totalProgramFunding: { value: { min: 50_000_000, max: 100_000_000 }, quote: 'a $50 to $100 million program' },
    expectedAwards: { value: { min: 20 }, quote: 'at least 20 awards' },
    assistanceListings: [{ value: '20.205', quote: '20.205' }],
  },
};

describe('the filters shown on the results screen', () => {
  it('lists every filter in the order of the Simpler.Grants.gov panel, with "Any" for what was not named', () => {
    const rows = describeFilters({ profile: EMPTY_PROFILE, includeHistorical: false, relaxed: [] });
    expect(rows.map((r) => r.label)).toEqual([
      'Agency', 'Opportunity status', 'Funding instrument', 'Eligibility', 'Category', 'Cost sharing', 'Posted date', 'Closing date range',
      'Award minimum', 'Award maximum', 'Estimated total program funding', 'Expected number of awards', 'Assistance listing number',
    ]);
    expect(rows.filter((r) => r.source === 'none').map((r) => r.value)).toEqual(Array(12).fill('Any'));
    expect(rows[0]).toMatchObject({ source: 'none', applied: 'no' });
    expect(rows[0].note).toMatch(/every agency is searched/);
    expect(rows[1]).toMatchObject({ source: 'rule', value: 'Forecasted and open', applied: 'yes' });
  });

  it('says the status came from the checkbox when history is included', () => {
    const status = describeFilters({ profile: EMPTY_PROFILE, includeHistorical: true, relaxed: [] })[1];
    expect(status).toMatchObject({ source: 'choice', value: 'Forecasted, open, closed and archived' });
    expect(status.note).toMatch(/you ticked/);
  });

  it('shows each named filter in plain words with the applicant\'s own words', () => {
    const rows = Object.fromEntries(describeFilters({ profile: ALL, includeHistorical: false, relaxed: [] }).map((r) => [r.id, r]));
    expect(rows.agency).toMatchObject({ value: 'AAA Federal Example Administration', source: 'words', quotes: ['Federal Example Administration'] });
    expect(rows.fundingInstrument.value).toBe('Cooperative agreement');
    expect(rows.applicantType).toMatchObject({ value: 'County governments', quotes: ['a county'] });
    expect(rows.applicantType.note).toMatch(/“Other” or “Unrestricted”/);
    expect(rows.fundingCategory.value).toBe('Infrastructure Investment and Jobs Act');
    expect(rows.costSharing.value).toBe('Not required');
    expect(rows.postDate.value).toBe('last 30 days');
    expect(rows.closeDate.value).toBe('next 90 days, until 2027-03-01');
    expect(rows.awardFloor.value).toBe('at least $1 million');
    expect(rows.awardCeiling.value).toBe('at most $5 million');
    expect(rows.totalProgramFunding.value).toBe('$50 million to $100 million');
    expect(rows.expectedAwards.value).toBe('at least 20');
    expect(rows.assistanceListing.value).toBe('20.205');
    for (const row of Object.values(rows)) if (row.source === 'words') expect(row.quotes.length).toBeGreaterThan(0);
  });

  it('marks the filters a fallback search left out, and only those', () => {
    const rows = Object.fromEntries(describeFilters({ profile: ALL, includeHistorical: false, relaxed: ['eligibility', 'cost sharing'] }).map((r) => [r.id, r]));
    expect(rows.applicantType.applied).toBe('relaxed');
    expect(rows.costSharing.applied).toBe('relaxed');
    expect(rows.fundingInstrument.applied).toBe('yes');
    expect(rows.agency.applied).toBe('yes');
    expect(rows.postDate.applied).toBe('yes');
  });
});
