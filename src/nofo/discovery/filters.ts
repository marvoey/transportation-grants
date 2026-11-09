import type { DateFilter, RangeFilter, SearchFilters, SearchRequestBody, SearchStatus } from '../simpler/search.js';
import { buildQuery } from './profile.js';
import { EMPTY_FILTERS, namedFilterKeys, type DateWindow, type ProfileFilters, type ProjectProfile, type Range } from './schemas.js';

/**
 * Turns a project profile into Simpler.Grants.gov searches.
 *
 * Where the filters come from: only from what the applicant said. Each filter in `profile.filters` carries the
 * applicant's own quote, and a filter that was not said is simply not set, so the search starts from ALL agencies and
 * is narrowed by the project words and by the filters the applicant named. The one default is status: open (posted or
 * forecasted), plus closed and archived when the applicant ticks the box.
 *
 * What live probing showed (2026-11-07), and what this file does about it:
 * - About 1,500 listings are open or forecasted across all agencies, so there is no "pull everything" search any more:
 *   the text query and the named filters do the narrowing.
 * - The query is capped at 100 characters (HTTP 422 otherwise).
 * - Several fields are unreliable on real listings: applicant type is often only "other", award ceilings are often null,
 *   funding categories are sometimes wrong. A filter on one of them can hide the right grant. So those filters are
 *   sent first, and when too few listings come back, a fallback search ("relaxed") leaves them out (see RELAXABLE).
 * - An applicant type filter also lets through listings that list only "other" or "unrestricted", for the same reason.
 * - Dates: "last N days" is `start_date_relative: -N` and "next N days" is `end_date_relative: N`.
 */

export const OPEN_STATUSES: SearchStatus[] = ['posted', 'forecasted'];
export const HISTORICAL_STATUSES: SearchStatus[] = ['closed', 'archived'];

export type PlanId = 'keywords' | 'filters_only' | 'historical_recent' | 'broad' | 'relaxed';

export interface SearchPlan {
  id: PlanId;
  /** Plain-language description shown to the user. */
  label: string;
  detail: string;
  body: SearchRequestBody;
}

/** The filters that are left out of the fallback search because the data behind them is often blank or "other". */
export const RELAXABLE = [
  'applicantTypes',
  'fundingCategories',
  'fundingInstruments',
  'costSharing',
  'awardFloor',
  'awardCeiling',
  'totalProgramFunding',
  'expectedAwards',
] as const;
export type RelaxableFilter = (typeof RELAXABLE)[number];

/** Added to an applicant type filter, because many real listings list only these. */
export const APPLICANT_TYPE_FALLBACKS = ['other', 'unrestricted'];

const page = (pageSize: number, order_by: 'relevancy' | 'post_date' | 'close_date', sort_direction: 'ascending' | 'descending') => ({
  page_offset: 1,
  page_size: pageSize,
  sort_order: [{ order_by, sort_direction }],
});

export interface PlanOptions {
  includeHistorical: boolean;
}

export const filtersOf = (profile: ProjectProfile): ProfileFilters => profile.filters ?? EMPTY_FILTERS;

/** True when the applicant named at least one filter (status is a default, not a named filter). */
export function hasNamedFilters(profile: ProjectProfile, skip: readonly string[] = []): boolean {
  return namedFilterKeys(profile.filters).some((key) => !skip.includes(key));
}

const dateFilter = (w: DateWindow, direction: 'past' | 'future'): DateFilter => {
  const out: DateFilter = {};
  if (w.withinDays !== undefined) {
    if (direction === 'past') out.start_date_relative = -w.withinDays;
    else {
      out.start_date_relative = 0;
      out.end_date_relative = w.withinDays;
    }
  }
  if (w.from) out.start_date = w.from;
  if (w.to) out.end_date = w.to;
  return out;
};

const rangeFilter = (r: Range): RangeFilter => ({ ...(r.min !== undefined ? { min: r.min } : {}), ...(r.max !== undefined ? { max: r.max } : {}) });

/** The API `filters` for a profile. `relaxed` leaves out the filters in RELAXABLE. */
export function buildFilters(profile: ProjectProfile, statuses: SearchStatus[], relaxed = false): SearchFilters {
  const f = filtersOf(profile);
  const filters: SearchFilters = { opportunity_status: { one_of: statuses } };

  const top = f.agencies.filter((a) => a.value.level === 'top').map((a) => a.value.code);
  const sub = f.agencies.filter((a) => a.value.level === 'sub').map((a) => a.value.code);
  if (top.length) filters.top_level_agency = { one_of: top };
  if (sub.length) filters.agency = { one_of: sub };
  if (f.postDate) filters.post_date = dateFilter(f.postDate.value, 'past');
  if (f.closeDate) filters.close_date = dateFilter(f.closeDate.value, 'future');
  if (f.assistanceListings.length) filters.assistance_listing_number = { one_of: f.assistanceListings.map((a) => a.value) };

  if (!relaxed) {
    if (f.fundingInstruments.length) filters.funding_instrument = { one_of: f.fundingInstruments.map((a) => a.value) };
    if (f.applicantTypes.length) filters.applicant_type = { one_of: [...new Set([...f.applicantTypes.map((a) => a.value as string), ...APPLICANT_TYPE_FALLBACKS])] };
    if (f.fundingCategories.length) filters.funding_category = { one_of: f.fundingCategories.map((a) => a.value) };
    if (f.costSharing) filters.is_cost_sharing = { one_of: [f.costSharing.value] };
    if (f.awardFloor) filters.award_floor = rangeFilter(f.awardFloor.value);
    if (f.awardCeiling) filters.award_ceiling = rangeFilter(f.awardCeiling.value);
    if (f.totalProgramFunding) filters.estimated_total_program_funding = rangeFilter(f.totalProgramFunding.value);
    if (f.expectedAwards) filters.expected_number_of_awards = rangeFilter(f.expectedAwards.value);
  }
  return filters;
}

const statusText = (statuses: SearchStatus[]): string =>
  statuses.length === 2 && statuses.includes('posted') ? 'posted or forecasted' : statuses.includes('posted') ? 'any status including closed and archived' : 'closed or archived';

function filterSentence(profile: ProjectProfile, relaxed: boolean): string {
  const f = filtersOf(profile);
  const parts: string[] = [];
  if (f.agencies.length) parts.push(`Agency: ${f.agencies.map((a) => a.value.name).join(', ')}.`);
  else parts.push('Any agency.');
  if (!relaxed) {
    if (f.fundingInstruments.length) parts.push(`Funding instrument: ${f.fundingInstruments.map((a) => a.value.replace(/_/g, ' ')).join(', ')}.`);
    if (f.applicantTypes.length) parts.push(`Eligibility: ${f.applicantTypes.map((a) => a.value.replace(/_/g, ' ')).join(', ')} (and listings that list only "other" or "unrestricted").`);
    if (f.fundingCategories.length) parts.push(`Category: ${f.fundingCategories.map((a) => a.value.replace(/_/g, ' ')).join(', ')}.`);
    if (f.costSharing) parts.push(f.costSharing.value ? 'Cost sharing required.' : 'No cost sharing.');
  }
  if (f.postDate) parts.push('Posted date limited.');
  if (f.closeDate) parts.push('Closing date limited.');
  return parts.join(' ');
}

/** Searches that always run for a turn. Empty when there is nothing to search with (no project words and no named filter). */
export function primaryPlans(profile: ProjectProfile, options: PlanOptions): SearchPlan[] {
  const plans: SearchPlan[] = [];
  const query = buildQuery(profile.terms);
  const named = hasNamedFilters(profile);
  const openStatuses = OPEN_STATUSES;
  const keywordStatuses: SearchStatus[] = options.includeHistorical ? [...OPEN_STATUSES, ...HISTORICAL_STATUSES] : OPEN_STATUSES;

  if (query) {
    plans.push({
      id: 'keywords',
      label: `Opportunities matching: ${profile.terms.slice(0, 4).join(', ')}`,
      detail: `${filterSentence(profile, false)} Status: ${statusText(keywordStatuses)}. Any of the words, best text match first.`,
      body: {
        query,
        query_operator: 'OR',
        filters: buildFilters(profile, keywordStatuses),
        pagination: page(100, 'relevancy', 'descending'),
      },
    });
  }

  if (named) {
    plans.push({
      id: 'filters_only',
      label: 'Open opportunities that fit the filters you named',
      detail: `${filterSentence(profile, false)} Status: ${statusText(openStatuses)}. Soonest deadline first, whatever the project words.`,
      body: { filters: buildFilters(profile, openStatuses), pagination: page(100, 'close_date', 'ascending') },
    });
    if (options.includeHistorical) {
      plans.push({
        id: 'historical_recent',
        label: 'Recent closed and archived opportunities that fit the filters you named',
        detail: `${filterSentence(profile, false)} Status: closed or archived. Most recently posted first (historical, not open for applications).`,
        body: { filters: buildFilters(profile, HISTORICAL_STATUSES), pagination: page(100, 'post_date', 'descending') },
      });
    }
  }

  if (plans.length === 0) {
    plans.push({
      id: 'broad',
      label: 'Open opportunities, soonest deadline first',
      detail: 'No project words and no filter were given, so this is every kind of open opportunity, soonest deadline first.',
      body: { filters: buildFilters(profile, openStatuses), pagination: page(50, 'close_date', 'ascending') },
    });
  }
  return plans;
}

/**
 * The fallback search, run only when the first round left too few likely matches. Same words, but without the filters
 * whose data is often blank or "other". Null when there is nothing to leave out, or no words to search with.
 */
export function relaxedPlan(profile: ProjectProfile, options: PlanOptions): SearchPlan | null {
  const query = buildQuery(profile.terms);
  if (!query) return null;
  const dropped = droppedFilters(profile);
  if (dropped.length === 0) return null;
  const statuses: SearchStatus[] = options.includeHistorical ? [...OPEN_STATUSES, ...HISTORICAL_STATUSES] : OPEN_STATUSES;
  return {
    id: 'relaxed',
    label: `Opportunities matching: ${profile.terms.slice(0, 4).join(', ')} (without ${dropped.length} filter${dropped.length === 1 ? '' : 's'})`,
    detail: `${filterSentence(profile, true)} Status: ${statusText(statuses)}. Any of the words, best text match first. Left out because few listings matched: ${dropped.join(', ')}.`,
    body: { query, query_operator: 'OR', filters: buildFilters(profile, statuses, true), pagination: page(100, 'relevancy', 'descending') },
  };
}

const RELAXABLE_LABELS: Record<RelaxableFilter, string> = {
  applicantTypes: 'eligibility',
  fundingCategories: 'category',
  fundingInstruments: 'funding instrument',
  costSharing: 'cost sharing',
  awardFloor: 'award minimum',
  awardCeiling: 'award maximum',
  totalProgramFunding: 'estimated program funding',
  expectedAwards: 'expected number of awards',
};

/** Plain names of the named filters that the fallback search would leave out. */
export function droppedFilters(profile: ProjectProfile): string[] {
  const f = filtersOf(profile);
  return RELAXABLE.filter((key) => {
    const v = f[key];
    return Array.isArray(v) ? v.length > 0 : v !== undefined;
  }).map((key) => RELAXABLE_LABELS[key]);
}
