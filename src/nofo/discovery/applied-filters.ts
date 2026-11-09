import { filtersOf } from './filters.js';
import { money } from './rank.js';
import type { AppliedFilter, DateWindow, OpportunityApplicantType, ProjectProfile, Range } from './schemas.js';

/**
 * The filters as the results screen shows them, in the order and with the names of the filter panel on
 * simpler.grants.gov. Written here, in code, from the verified profile and from what the searches really did, so
 * the screen cannot drift from the requests. The only words of the applicant's that appear are the verbatim quotes
 * that already back each filter.
 */

const APPLICANT_LABELS: Record<OpportunityApplicantType, string> = {
  state_governments: 'State governments',
  county_governments: 'County governments',
  city_or_township_governments: 'City or township governments',
  special_district_governments: 'Special district governments',
  independent_school_districts: 'Independent school districts',
  public_and_state_institutions_of_higher_education: 'Public and state institutions of higher education',
  private_institutions_of_higher_education: 'Private institutions of higher education',
  federally_recognized_native_american_tribal_governments: 'Federally recognized Native American tribal governments',
  other_native_american_tribal_organizations: 'Other Native American tribal organizations',
  public_and_indian_housing_authorities: 'Public and Indian housing authorities',
  nonprofits_non_higher_education_with_501c3: 'Nonprofits (non-higher education) with 501(c)(3)',
  nonprofits_non_higher_education_without_501c3: 'Nonprofits (non-higher education) without 501(c)(3)',
  individuals: 'Individuals',
  for_profit_organizations_other_than_small_businesses: 'For-profit organizations other than small businesses',
  small_businesses: 'Small businesses',
  other: 'Other',
  unrestricted: 'Unrestricted',
};

const CATEGORY_LABELS: Record<string, string> = {
  infrastructure_investment_and_jobs_act: 'Infrastructure Investment and Jobs Act',
  science_technology_and_other_research_and_development: 'Science, technology and other research and development',
  employment_labor_and_training: 'Employment, labor and training',
  law_justice_and_legal_services: 'Law, justice and legal services',
  income_security_and_social_services: 'Income security and social services',
  energy_infrastructure_and_critical_mineral_and_materials: 'Energy infrastructure and critical minerals and materials',
  affordable_care_act: 'Affordable Care Act',
  recovery_act: 'Recovery Act',
};

const humanize = (value: string): string => {
  const text = value.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const categoryLabel = (value: string): string => CATEGORY_LABELS[value] ?? humanize(value);

function windowText(w: DateWindow, direction: 'past' | 'future'): string {
  const parts: string[] = [];
  if (w.withinDays !== undefined) parts.push(direction === 'past' ? `last ${w.withinDays} days` : `next ${w.withinDays} days`);
  if (w.from && w.to) parts.push(`${w.from} to ${w.to}`);
  else if (w.from) parts.push(`from ${w.from}`);
  else if (w.to) parts.push(`until ${w.to}`);
  return parts.join(', ');
}

function rangeText(r: Range, dollars: boolean): string {
  const fmt = (n: number): string => (dollars ? money(n) : String(n));
  if (r.min !== undefined && r.max !== undefined) return `${fmt(r.min)} to ${fmt(r.max)}`;
  if (r.min !== undefined) return `at least ${fmt(r.min)}`;
  return `at most ${fmt(r.max as number)}`;
}

export interface DescribeFiltersInput {
  profile: ProjectProfile;
  includeHistorical: boolean;
  /** The plain names (from `droppedFilters`) of the filters a fallback search left out; empty when no fallback ran. */
  relaxed: string[];
}

export function describeFilters(input: DescribeFiltersInput): AppliedFilter[] {
  const f = filtersOf(input.profile);
  const relaxedSet = new Set(input.relaxed);
  const fallbackNote = (name: string): Pick<AppliedFilter, 'applied'> => ({ applied: relaxedSet.has(name) ? 'relaxed' : 'yes' });
  const none = (id: AppliedFilter['id'], label: string): AppliedFilter => ({ id, label, value: 'Any', source: 'none', quotes: [], applied: 'no' });

  const out: AppliedFilter[] = [];

  out.push(
    f.agencies.length
      ? { id: 'agency', label: 'Agency', value: f.agencies.map((a) => a.value.name).join(', '), source: 'words', quotes: f.agencies.map((a) => a.quote), applied: 'yes' }
      : { ...none('agency', 'Agency'), note: 'No agency was named, so every agency is searched.' }
  );

  out.push({
    id: 'status',
    label: 'Opportunity status',
    value: input.includeHistorical ? 'Forecasted, open, closed and archived' : 'Forecasted and open',
    source: input.includeHistorical ? 'choice' : 'rule',
    quotes: [],
    applied: 'yes',
    note: input.includeHistorical ? 'Because you ticked “Include closed and archived opportunities”.' : 'The default: only opportunities that are open or about to open.',
  });

  out.push(
    f.fundingInstruments.length
      ? { id: 'fundingInstrument', label: 'Funding instrument', value: f.fundingInstruments.map((i) => humanize(i.value)).join(', '), source: 'words', quotes: f.fundingInstruments.map((i) => i.quote), ...fallbackNote('funding instrument') }
      : none('fundingInstrument', 'Funding instrument')
  );

  out.push(
    f.applicantTypes.length
      ? {
          id: 'applicantType',
          label: 'Eligibility',
          value: f.applicantTypes.map((t) => APPLICANT_LABELS[t.value]).join(', '),
          source: 'words',
          quotes: f.applicantTypes.map((t) => t.quote),
          ...fallbackNote('eligibility'),
          note: 'Listings that list only “Other” or “Unrestricted” are let through too, because many real listings do.',
        }
      : none('applicantType', 'Eligibility')
  );

  out.push(
    f.fundingCategories.length
      ? { id: 'fundingCategory', label: 'Category', value: f.fundingCategories.map((c) => categoryLabel(c.value)).join(', '), source: 'words', quotes: f.fundingCategories.map((c) => c.quote), ...fallbackNote('category') }
      : none('fundingCategory', 'Category')
  );

  out.push(
    f.costSharing
      ? { id: 'costSharing', label: 'Cost sharing', value: f.costSharing.value ? 'Required' : 'Not required', source: 'words', quotes: [f.costSharing.quote], ...fallbackNote('cost sharing') }
      : none('costSharing', 'Cost sharing')
  );

  out.push(f.postDate ? { id: 'postDate', label: 'Posted date', value: windowText(f.postDate.value, 'past'), source: 'words', quotes: [f.postDate.quote], applied: 'yes' } : none('postDate', 'Posted date'));
  out.push(f.closeDate ? { id: 'closeDate', label: 'Closing date range', value: windowText(f.closeDate.value, 'future'), source: 'words', quotes: [f.closeDate.quote], applied: 'yes' } : none('closeDate', 'Closing date range'));

  const range = (
    id: AppliedFilter['id'],
    label: string,
    entry: { value: Range; quote: string } | undefined,
    dollars: boolean,
    name: string
  ): AppliedFilter =>
    entry ? { id, label, value: rangeText(entry.value, dollars), source: 'words', quotes: [entry.quote], ...fallbackNote(name) } : none(id, label);
  out.push(range('awardFloor', 'Award minimum', f.awardFloor, true, 'award minimum'));
  out.push(range('awardCeiling', 'Award maximum', f.awardCeiling, true, 'award maximum'));
  out.push(range('totalProgramFunding', 'Estimated total program funding', f.totalProgramFunding, true, 'estimated program funding'));
  out.push(range('expectedAwards', 'Expected number of awards', f.expectedAwards, false, 'expected number of awards'));

  out.push(
    f.assistanceListings.length
      ? { id: 'assistanceListing', label: 'Assistance listing number', value: f.assistanceListings.map((a) => a.value).join(', '), source: 'words', quotes: f.assistanceListings.map((a) => a.quote), applied: 'yes' }
      : none('assistanceListing', 'Assistance listing number')
  );

  return out;
}
