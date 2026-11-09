import { z } from 'zod';

/**
 * Project profile for grant discovery. Deliberately small: only what can change a search or a ranking.
 * Everything here comes from the applicant's own words (each value carries a verbatim quote that code
 * verified); nothing is inferred. Search `terms` are the one exception: they are search hints, not
 * facts, so they are sanitized in code instead of quoted.
 */

export const PROJECT_TYPES = [
  'bridge',
  'roadway',
  'safety',
  'bike_ped',
  'transit',
  'rail',
  'freight_port',
  'aviation',
  'wildlife_connectivity',
  'resilience',
  'planning',
  'technology',
  'other',
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  bridge: 'Bridge',
  roadway: 'Roadway / highway',
  safety: 'Safety',
  bike_ped: 'Bicycle / pedestrian',
  transit: 'Transit',
  rail: 'Rail',
  freight_port: 'Freight / port',
  aviation: 'Aviation',
  wildlife_connectivity: 'Wildlife crossing / connectivity',
  resilience: 'Resilience / disaster',
  planning: 'Planning',
  technology: 'Technology / ITS',
  other: 'Other',
};

export const DISCOVERY_APPLICANT_TYPES = ['state', 'county', 'city_or_township', 'special_district', 'tribal', 'mpo', 'other'] as const;
export type DiscoveryApplicantType = (typeof DISCOVERY_APPLICANT_TYPES)[number];

export const DISCOVERY_PHASES = ['planning', 'design', 'construction_ready'] as const;
export type DiscoveryPhase = (typeof DISCOVERY_PHASES)[number];

/**
 * The values Simpler.Grants.gov accepts for its enumerated filters (from its OpenAPI document). They are the only
 * values a filter can take, so a made-up value can never reach a request.
 */
export const FUNDING_INSTRUMENTS = ['cooperative_agreement', 'grant', 'procurement_contract', 'other'] as const;
export type FundingInstrument = (typeof FUNDING_INSTRUMENTS)[number];

export const OPPORTUNITY_APPLICANT_TYPES = [
  'state_governments',
  'county_governments',
  'city_or_township_governments',
  'special_district_governments',
  'independent_school_districts',
  'public_and_state_institutions_of_higher_education',
  'private_institutions_of_higher_education',
  'federally_recognized_native_american_tribal_governments',
  'other_native_american_tribal_organizations',
  'public_and_indian_housing_authorities',
  'nonprofits_non_higher_education_with_501c3',
  'nonprofits_non_higher_education_without_501c3',
  'individuals',
  'for_profit_organizations_other_than_small_businesses',
  'small_businesses',
  'other',
  'unrestricted',
] as const;
export type OpportunityApplicantType = (typeof OPPORTUNITY_APPLICANT_TYPES)[number];

export const FUNDING_CATEGORIES = [
  'recovery_act',
  'agriculture',
  'arts',
  'business_and_commerce',
  'community_development',
  'consumer_protection',
  'disaster_prevention_and_relief',
  'education',
  'employment_labor_and_training',
  'energy',
  'environment',
  'food_and_nutrition',
  'health',
  'housing',
  'humanities',
  'infrastructure_investment_and_jobs_act',
  'information_and_statistics',
  'income_security_and_social_services',
  'law_justice_and_legal_services',
  'natural_resources',
  'opportunity_zone_benefits',
  'regional_development',
  'science_technology_and_other_research_and_development',
  'transportation',
  'affordable_care_act',
  'other',
  'energy_infrastructure_and_critical_mineral_and_materials',
  'recreation_and_tourism',
] as const;
export type FundingCategory = (typeof FUNDING_CATEGORIES)[number];

const quoted = <T extends z.ZodTypeAny>(value: T) => z.object({ value, quote: z.string().min(1).max(1000) }).strict();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** A window on a date: "within N days" (last N days for posting, next N days for closing) and/or fixed dates. */
export const DateWindowSchema = z
  .object({ withinDays: z.number().int().min(1).max(3650).optional(), from: isoDate.optional(), to: isoDate.optional() })
  .strict()
  .refine((w) => w.withinDays !== undefined || w.from !== undefined || w.to !== undefined, 'empty date window');
export type DateWindow = z.infer<typeof DateWindowSchema>;

/** A minimum and/or maximum. */
export const RangeSchema = z
  .object({ min: z.number().nonnegative().max(1e12).optional(), max: z.number().nonnegative().max(1e12).optional() })
  .strict()
  .refine((r) => r.min !== undefined || r.max !== undefined, 'empty range');
export type Range = z.infer<typeof RangeSchema>;

export const ResolvedAgencySchema = z
  .object({
    /** The code the API filters on (a top-level agency such as "XYZ", or a sub-agency such as "XYZ-ABC"). */
    code: z.string().min(1).max(80),
    name: z.string().min(1).max(300),
    level: z.enum(['top', 'sub']),
  })
  .strict();
export type ResolvedAgency = z.infer<typeof ResolvedAgencySchema>;

/**
 * The Simpler.Grants.gov filters the applicant asked for in their own words. Every entry carries a verbatim quote that
 * code checked against the applicant's messages; nothing is inferred from the kind of project. A filter that is not here
 * is "any", not a guess.
 */
export const ProfileFiltersSchema = z
  .object({
    agencies: z.array(quoted(ResolvedAgencySchema)).max(5),
    fundingInstruments: z.array(quoted(z.enum(FUNDING_INSTRUMENTS))).max(4),
    applicantTypes: z.array(quoted(z.enum(OPPORTUNITY_APPLICANT_TYPES))).max(6),
    fundingCategories: z.array(quoted(z.enum(FUNDING_CATEGORIES))).max(6),
    /** true = the listing says cost sharing is required, false = it says it is not. */
    costSharing: quoted(z.boolean()).optional(),
    /** Last N days / fixed dates. */
    postDate: quoted(DateWindowSchema).optional(),
    /** Next N days / fixed dates. */
    closeDate: quoted(DateWindowSchema).optional(),
    awardFloor: quoted(RangeSchema).optional(),
    awardCeiling: quoted(RangeSchema).optional(),
    totalProgramFunding: quoted(RangeSchema).optional(),
    expectedAwards: quoted(RangeSchema).optional(),
    assistanceListings: z.array(quoted(z.string().regex(/^\d{2}\.\d{3}$/))).max(5),
  })
  .strict();
export type ProfileFilters = z.infer<typeof ProfileFiltersSchema>;

export const EMPTY_FILTERS: ProfileFilters = { agencies: [], fundingInstruments: [], applicantTypes: [], fundingCategories: [], assistanceListings: [] };

/** The keys of the filters the applicant named (status is a default, not a named filter). */
export function namedFilterKeys(filters: ProfileFilters | undefined): Array<keyof ProfileFilters> {
  if (!filters) return [];
  return (Object.keys(filters) as Array<keyof ProfileFilters>).filter((key) => {
    const v = filters[key];
    return Array.isArray(v) ? v.length > 0 : v !== undefined;
  });
}

export const ProjectProfileSchema = z
  .object({
    projectTypes: z.array(quoted(z.enum(PROJECT_TYPES))).max(4),
    applicantType: quoted(z.enum(DISCOVERY_APPLICANT_TYPES)).optional(),
    phase: quoted(z.enum(DISCOVERY_PHASES)).optional(),
    /** What they plan to ask for. Never the total project cost. */
    federalAskUsd: quoted(z.number().positive().max(1e11)).optional(),
    totalCostUsd: quoted(z.number().positive().max(1e11)).optional(),
    stateName: quoted(z.string().min(1).max(100)).optional(),
    /** The filters the applicant named, each with their words. Absent = none were named. */
    filters: ProfileFiltersSchema.optional(),
    /** Sanitized search hints (see sanitizeTerms). Not facts. */
    terms: z.array(z.string().min(2).max(40)).max(6),
  })
  .strict();
export type ProjectProfile = z.infer<typeof ProjectProfileSchema>;

export const EMPTY_PROFILE: ProjectProfile = { projectTypes: [], terms: [] };

// ---------------------------------------------------------------------------
// Request / response
// ---------------------------------------------------------------------------

export const MAX_USER_MESSAGES = 6;

/**
 * The guided questions, in the order they are asked. Each one fills one field of the profile, so code can tell whether
 * it is still missing. The wording is a fixed template in service.ts; no model writes a question.
 */
export const GUIDED_QUESTION_IDS = ['projectType', 'applicant', 'phase', 'request'] as const;
export type GuidedQuestionId = (typeof GUIDED_QUESTION_IDS)[number];

export interface GuidedQuestion {
  id: GuidedQuestionId;
  text: string;
}

/** The applicant's messages only (the app writes the other side in code). */
export const UserMessagesSchema = z
  .array(z.object({ role: z.literal('user'), content: z.string().trim().min(1).max(4000) }).strict())
  .min(1)
  .max(MAX_USER_MESSAGES);

export const DiscoverInputSchema = z
  .object({
    messages: UserMessagesSchema,
    /** Also search closed and archived opportunities (labeled historical). */
    includeHistorical: z.boolean().optional(),
    /** "Search now": never ask, search with what is known. */
    forceResults: z.boolean().optional(),
    /** Which guided questions this conversation has already been shown, so none is asked twice. */
    asked: z.array(z.enum(GUIDED_QUESTION_IDS)).max(GUIDED_QUESTION_IDS.length).optional(),
    /** Also return the exact Simpler.Grants.gov requests and responses, for inspection. */
    inspect: z.boolean().optional(),
  })
  .strict();
export type DiscoverInput = z.infer<typeof DiscoverInputSchema>;

export interface ShortlistItem {
  opportunityId: string;
  opportunityNumber: string | null;
  title: string;
  agency: string | null;
  status: string;
  /** True for closed or archived opportunities. */
  historical: boolean;
  closeDate: string | null;
  postDate: string | null;
  awardCeiling: number | null;
  awardFloor: number | null;
  isCostSharing: boolean | null;
  applicantTypes: string[];
  /** 'likely' = a project term matched or the category fits; 'weaker' = closest remaining. */
  match: 'likely' | 'weaker';
  /** Written by code from API fields. */
  whyItMayFit: string[];
  watchOuts: string[];
  /** Earlier or other editions of the same program that were folded into this entry. */
  otherEditions: number;
  additionalInfoUrl: string | null;
  /** The opportunity's page on Simpler.Grants.gov (built from its ID, never from listing text). */
  simplerUrl: string | null;
  /**
   * Filled in by the web route (not the service): true when this server already holds extracted
   * requirements for the opportunity, so it can be opened in the Assess tab.
   */
  readyToAssess?: boolean;
}

export type { ConsoleLine, ProgressEvent } from '../progress.js';

export type TraceActor = 'you' | 'model' | 'code';

/** One step of how the API parameters were built from what the applicant said. */
export interface TraceStep {
  actor: TraceActor;
  title: string;
  detail: string;
  items?: string[];
}

/** Where one parameter of one request came from. 'rule' = fixed in code; 'words' = from the applicant's words; 'choice' = a checkbox the applicant ticked. */
export interface ParameterSource {
  /** Which search (keywords, filters_only, ...). */
  call: string;
  parameter: string;
  value: string;
  origin: 'rule' | 'words' | 'choice';
  why: string;
}

export interface BuildTrace {
  steps: TraceStep[];
  parameters: ParameterSource[];
}

/** One scored listing, for the "all listings and their scores" box. The parts add up to the score. */
export interface ScoredListing {
  opportunityId: string;
  opportunityNumber: string | null;
  title: string;
  status: string;
  historical: boolean;
  score: number;
  match: 'likely' | 'weaker';
  /** True when it is in the shortlist. */
  shown: boolean;
  /** Plain reason it was shown or left out. */
  note: string;
  otherEditions: number;
  parts: Array<{ label: string; points: number }>;
  simplerUrl: string | null;
}

export type AppliedFilterId =
  | 'agency'
  | 'status'
  | 'fundingInstrument'
  | 'applicantType'
  | 'fundingCategory'
  | 'costSharing'
  | 'postDate'
  | 'closeDate'
  | 'awardFloor'
  | 'awardCeiling'
  | 'totalProgramFunding'
  | 'expectedAwards'
  | 'assistanceListing';

/**
 * One filter as it appears on the results screen, mirroring the filter panel on Simpler.Grants.gov. Written by code
 * from the profile and the searches that actually ran.
 *  - source "words": the applicant asked for it (the quote is theirs). "rule": a fixed default. "choice": a checkbox.
 *    "none": not set, so the search is not narrowed by it.
 *  - applied: "yes" = sent with the main searches; "relaxed" = sent first, then left out of the fallback search because
 *    too few listings matched; "no" = not set.
 */
export interface AppliedFilter {
  id: AppliedFilterId;
  label: string;
  /** Plain-language value, or "Any". */
  value: string;
  source: 'words' | 'rule' | 'choice' | 'none';
  /** The applicant's own words (one per item for a list). */
  quotes: string[];
  applied: 'yes' | 'relaxed' | 'no';
  /** Extra plain explanation (for example that "other" and "unrestricted" were added to an applicant type filter). */
  note?: string;
}

export interface FilterNote {
  /** Plain-language description of one search that was run. */
  label: string;
  detail: string;
  records: number | null;
}

/** One Simpler.Grants.gov search as it really happened. Contains no credentials: the key is a header and is never recorded. */
export interface SearchInspection {
  /** Which search this was (keywords, filters_only, historical_recent, relaxed). */
  planId: string;
  label: string;
  /** The JSON body that was POSTed to /v1/opportunities/search. */
  request: unknown;
  /** The JSON body that came back, exactly as received. Null when the search failed. */
  response: unknown;
  ok: boolean;
  /** Set when the search failed. Safe to show. */
  error: string | null;
  /** True when no request was sent because a recent identical search was reused. */
  cached: boolean;
  elapsedMs: number;
  /** Listings in this response / the API's total for the query / listings that did not fit the expected shape. */
  returned: number;
  totalRecords: number | null;
  skipped: number;
}

/** One request made to Simpler.Grants.gov, as it was sent. Contains no credentials: the key is a header the server adds. */
export interface ApiCall {
  planId: string;
  label: string;
  method: 'POST';
  url: string;
  /** The key's value is a placeholder, never the real key. */
  headers: Record<string, string>;
  body: unknown;
  /** The same request as a shell command, with the key read from the reader's own environment. */
  curl: string;
  /** True when a request really went out; false when a recent identical answer was reused or the search failed to start. */
  sent: boolean;
  cached: boolean;
  ok: boolean;
  error: string | null;
  returned: number;
  totalRecords: number | null;
}

export interface DiscoverResult {
  preliminary: true;
  stage: 'ask' | 'results';
  /** The facts understood so far, each with the applicant's own words. */
  profile: ProjectProfile;
  /** stage "ask": the guided questions for this round (search is held back). stage "results": optional refinements, only when the user skipped the questions. */
  questions: GuidedQuestion[];
  shortlist: ShortlistItem[];
  searches: FilterNote[];
  /** The Simpler.Grants.gov filters, each with where it came from (results stage only). */
  appliedFilters?: AppliedFilter[];
  /** Plain-language summary of what was found, written by code. */
  summary: string;
  warnings: string[];
  includeHistorical: boolean;
  disclaimer: string;
  /** How the API parameters were built from the applicant's words, and by whom (results stage only). */
  trace?: BuildTrace;
  /** Every listing that was scored, best first, with what made up its score (results stage only). */
  scored?: ScoredListing[];
  /** The requests that were made, with every parameter (results stage only). */
  apiCalls?: ApiCall[];
  /** A short plain-language explanation of the search (results stage only). */
  explanation?: { text: string; source: 'model' | 'code' };
  /** Present only when the request asked to inspect the Simpler.Grants.gov traffic. */
  inspection?: SearchInspection[];
}

export const DISCOVERY_DISCLAIMER =
  'Preliminary starting point only. This list is built from public Simpler.Grants.gov listings and what you told us. It is not an eligibility determination, a recommendation, or a prediction of success. Check each notice of funding opportunity before deciding.';
