import { describe, expect, it } from 'vitest';
import { APPLICANT_TYPE_FALLBACKS, buildFilters, droppedFilters, hasNamedFilters, primaryPlans, relaxedPlan, type SearchPlan } from './filters.js';
import { EMPTY_PROFILE, type ProfileFilters, type ProjectProfile } from './schemas.js';

const bridge: ProjectProfile = {
  projectTypes: [{ value: 'bridge', quote: 'bridge' }],
  applicantType: { value: 'state', quote: 'state DOT' },
  federalAskUsd: { value: 25_000_000, quote: '$25 million' },
  terms: ['bridge', 'infrastructure'],
};

const withFilters = (filters: Partial<ProfileFilters>, base: ProjectProfile = bridge): ProjectProfile => ({
  ...base,
  filters: { agencies: [], fundingInstruments: [], applicantTypes: [], fundingCategories: [], assistanceListings: [], ...filters },
});

const ALL_FILTERS = withFilters({
  agencies: [
    { value: { code: 'AAA', name: 'Department of Example', level: 'top' }, quote: 'Department of Example' },
    { value: { code: 'AAA-BBB', name: 'Example Sub Office', level: 'sub' }, quote: 'Example Sub Office' },
  ],
  fundingInstruments: [{ value: 'grant', quote: 'a grant' }],
  applicantTypes: [{ value: 'county_governments', quote: 'a county' }],
  fundingCategories: [{ value: 'transportation', quote: 'transportation funding' }],
  costSharing: { value: false, quote: 'we cannot provide a match' },
  postDate: { value: { withinDays: 30 }, quote: 'posted in the last 30 days' },
  closeDate: { value: { withinDays: 90, to: '2027-03-01' }, quote: 'closing in the next 90 days, before March 1, 2027' },
  awardFloor: { value: { min: 1_000_000 }, quote: 'at least $1 million' },
  awardCeiling: { value: { max: 5_000_000 }, quote: 'no more than $5 million' },
  totalProgramFunding: { value: { min: 50_000_000 }, quote: 'a $50 million program' },
  expectedAwards: { value: { min: 20 }, quote: 'at least 20 awards' },
  assistanceListings: [{ value: '20.205', quote: '20.205' }],
});

const allPlans = (profile: ProjectProfile, includeHistorical: boolean): SearchPlan[] => {
  const relaxed = relaxedPlan(profile, { includeHistorical });
  return [...primaryPlans(profile, { includeHistorical }), ...(relaxed ? [relaxed] : [])];
};

describe('search plans start from every agency', () => {
  it('set no agency unless the applicant named one', () => {
    for (const profile of [bridge, EMPTY_PROFILE, withFilters({ fundingInstruments: [{ value: 'grant', quote: 'a grant' }] })]) {
      for (const historical of [false, true]) {
        for (const plan of allPlans(profile, historical)) {
          expect(plan.body.filters?.top_level_agency).toBeUndefined();
          expect(plan.body.filters?.agency).toBeUndefined();
        }
      }
    }
  });

  it('never put what the applicant said about money or type into a request unless it is a named filter', () => {
    for (const plan of allPlans(bridge, true)) {
      expect(JSON.stringify(plan.body)).not.toContain('25000000');
      expect(JSON.stringify(plan.body)).not.toContain('state_governments');
      expect(Object.keys(plan.body.filters ?? {})).toEqual(['opportunity_status']);
    }
  });

  it('runs one keyword search with OR, relevancy order and a query of at most 100 characters', () => {
    const plans = primaryPlans(bridge, { includeHistorical: false });
    expect(plans.map((p) => p.id)).toEqual(['keywords']);
    const keywords = plans[0];
    expect(keywords.body.query).toBe('bridge infrastructure');
    expect(keywords.body.query_operator).toBe('OR');
    expect(keywords.body.filters?.opportunity_status?.one_of).toEqual(['posted', 'forecasted']);
    expect(keywords.body.pagination.sort_order[0].order_by).toBe('relevancy');

    const long: ProjectProfile = { ...bridge, terms: Array.from({ length: 6 }, (_, i) => `a-very-long-search-term-number-${i}`) };
    const longPlan = primaryPlans(long, { includeHistorical: false }).find((p) => p.id === 'keywords');
    expect((longPlan?.body.query ?? '').length).toBeLessThanOrEqual(100);
  });

  it('quotes multi-word terms as phrases', () => {
    const wildlife: ProjectProfile = { ...EMPTY_PROFILE, terms: ['wildlife crossing', 'highway'] };
    const keywords = primaryPlans(wildlife, { includeHistorical: false }).find((p) => p.id === 'keywords');
    expect(keywords?.body.query).toBe('"wildlife crossing" highway');
  });

  it('falls back to one broad search, soonest deadline first, when there are no words and no filters', () => {
    const plans = primaryPlans(EMPTY_PROFILE, { includeHistorical: false });
    expect(plans.map((p) => p.id)).toEqual(['broad']);
    expect(plans[0].body.query).toBeUndefined();
    expect(plans[0].body.pagination.sort_order).toEqual([{ order_by: 'close_date', sort_direction: 'ascending' }]);
    expect(relaxedPlan(EMPTY_PROFILE, { includeHistorical: false })).toBeNull();
  });

  it('historical mode widens the keyword statuses; open-only mode never asks for closed or archived', () => {
    const plans = primaryPlans(bridge, { includeHistorical: true });
    expect(plans.find((p) => p.id === 'keywords')?.body.filters?.opportunity_status?.one_of).toEqual(['posted', 'forecasted', 'closed', 'archived']);
    for (const plan of primaryPlans(bridge, { includeHistorical: false })) {
      expect(plan.body.filters?.opportunity_status?.one_of).not.toContain('closed');
      expect(plan.body.filters?.opportunity_status?.one_of).not.toContain('archived');
    }
  });
});

describe('named filters', () => {
  it('turn every one of the API filters on, with the values the applicant gave', () => {
    const plan = primaryPlans(ALL_FILTERS, { includeHistorical: false }).find((p) => p.id === 'keywords')!;
    const f = plan.body.filters!;
    expect(f.top_level_agency).toEqual({ one_of: ['AAA'] });
    expect(f.agency).toEqual({ one_of: ['AAA-BBB'] });
    expect(f.opportunity_status).toEqual({ one_of: ['posted', 'forecasted'] });
    expect(f.funding_instrument).toEqual({ one_of: ['grant'] });
    expect(f.funding_category).toEqual({ one_of: ['transportation'] });
    expect(f.is_cost_sharing).toEqual({ one_of: [false] });
    expect(f.post_date).toEqual({ start_date_relative: -30 });
    expect(f.close_date).toEqual({ start_date_relative: 0, end_date_relative: 90, end_date: '2027-03-01' });
    expect(f.award_floor).toEqual({ min: 1_000_000 });
    expect(f.award_ceiling).toEqual({ max: 5_000_000 });
    expect(f.estimated_total_program_funding).toEqual({ min: 50_000_000 });
    expect(f.expected_number_of_awards).toEqual({ min: 20 });
    expect(f.assistance_listing_number).toEqual({ one_of: ['20.205'] });
    expect(Object.keys(f).sort()).toEqual(
      ['agency', 'applicant_type', 'assistance_listing_number', 'award_ceiling', 'award_floor', 'close_date', 'estimated_total_program_funding', 'expected_number_of_awards', 'funding_category', 'funding_instrument', 'is_cost_sharing', 'opportunity_status', 'post_date', 'top_level_agency'].sort()
    );
  });

  it('let an applicant type filter through listings that list only "other" or "unrestricted"', () => {
    const f = buildFilters(ALL_FILTERS, ['posted', 'forecasted']);
    expect(f.applicant_type?.one_of).toEqual(['county_governments', ...APPLICANT_TYPE_FALLBACKS]);
  });

  it('add a filters-only search, whatever the words, soonest deadline first', () => {
    const plans = primaryPlans(ALL_FILTERS, { includeHistorical: false });
    expect(plans.map((p) => p.id)).toEqual(['keywords', 'filters_only']);
    const only = plans[1];
    expect(only.body.query).toBeUndefined();
    expect(only.body.pagination.sort_order).toEqual([{ order_by: 'close_date', sort_direction: 'ascending' }]);
    // No filters named: no filters-only search.
    expect(primaryPlans(bridge, { includeHistorical: false }).map((p) => p.id)).toEqual(['keywords']);
  });

  it('search with filters alone when there are no project words but a filter was named', () => {
    const profile = withFilters({ fundingInstruments: [{ value: 'cooperative_agreement', quote: 'a cooperative agreement' }] }, EMPTY_PROFILE);
    expect(primaryPlans(profile, { includeHistorical: false }).map((p) => p.id)).toEqual(['filters_only']);
    expect(hasNamedFilters(profile)).toBe(true);
    expect(hasNamedFilters(bridge)).toBe(false);
  });

  it('historical mode adds a closed/archived search over the named filters, newest posted first', () => {
    const plans = primaryPlans(ALL_FILTERS, { includeHistorical: true });
    const history = plans.find((p) => p.id === 'historical_recent');
    expect(history?.body.filters?.opportunity_status?.one_of).toEqual(['closed', 'archived']);
    expect(history?.body.pagination.sort_order).toEqual([{ order_by: 'post_date', sort_direction: 'descending' }]);
    // Without a named filter that search would be every old listing of every agency, so it does not run.
    expect(primaryPlans(bridge, { includeHistorical: true }).find((p) => p.id === 'historical_recent')).toBeUndefined();
  });
});

describe('the fallback search', () => {
  it('keeps the words, agency, dates and status, and drops the filters whose data is unreliable', () => {
    const plan = relaxedPlan(ALL_FILTERS, { includeHistorical: false })!;
    expect(plan.id).toBe('relaxed');
    expect(plan.body.query).toBe('bridge infrastructure');
    const keys = Object.keys(plan.body.filters ?? {}).sort();
    expect(keys).toEqual(['agency', 'assistance_listing_number', 'close_date', 'opportunity_status', 'post_date', 'top_level_agency']);
    expect(plan.detail).toMatch(/Left out because few listings matched/);
  });

  it('does not exist when no unreliable filter was named, so there is nothing to leave out', () => {
    expect(relaxedPlan(bridge, { includeHistorical: false })).toBeNull();
    expect(relaxedPlan(withFilters({ agencies: [{ value: { code: 'AAA', name: 'Department of Example', level: 'top' }, quote: 'x' }] }), { includeHistorical: false })).toBeNull();
  });

  it('names the filters it left out in plain words', () => {
    expect(droppedFilters(ALL_FILTERS)).toEqual([
      'eligibility',
      'category',
      'funding instrument',
      'cost sharing',
      'award minimum',
      'award maximum',
      'estimated program funding',
      'expected number of awards',
    ]);
    expect(droppedFilters(bridge)).toEqual([]);
  });
});

describe('plain-language descriptions', () => {
  it('describe each search without API field names', () => {
    for (const plan of allPlans(ALL_FILTERS, true)) {
      expect(plan.label.length).toBeGreaterThan(10);
      expect(plan.detail).not.toMatch(/one_of|top_level_agency|opportunity_status/);
    }
  });
});
