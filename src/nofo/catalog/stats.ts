import { NOFO_NAME } from './listings.js';

/**
 * Summary statistics over a set of Simpler.Grants.gov opportunity records (open and forecasted listings).
 *
 * Records are added one at a time and only counters are kept, so a large file never has to fit in memory. The
 * result is plain numbers and short plain-language notes: it never includes a description, a contact or any
 * other text from the listings, except agency names (trimmed) and the allowed-value codes the API itself defines.
 *
 * Nothing here knows about a particular program or agency. "Findings that matter" are the data cautions in
 * docs/SIMPLER_GRANTS_API_DATA.md, measured instead of quoted.
 */

export interface CountRow {
  /** The code or name counted. */
  key: string;
  count: number;
}

export interface Finding {
  id: string;
  title: string;
  /** How many listings. */
  count: number;
  /** Out of how many listings (the denominator the count is measured against). */
  of: number;
  /** One or two plain sentences: why it matters. */
  note: string;
}

export interface MoneySummary {
  filled: number;
  zero: number;
  /** Smallest, median and largest value above zero; null when there are none. */
  min: number | null;
  median: number | null;
  max: number | null;
}

/** What the single-listing call adds: the documents attached to a listing, and its application windows. */
export interface DocumentStats {
  /** Listings whose record has an `attachments` list at all (the denominator for everything below). */
  withList: number;
  /** Listings with at least one attached document. */
  withDocuments: number;
  /** Listings with at least one document, by listing status. */
  withDocumentsByStatus: CountRow[];
  /** All documents attached across the listings. */
  totalDocuments: number;
  /** Documents by the type the API declares (not checked against the file). */
  byDeclaredType: CountRow[];
  /** Listings with a document whose file name or description mentions NOFO or "notice of funding". A name match, not a document type. */
  mentionsNofo: number;
  /** Listings with at least one application window (`competitions`). */
  withCompetition: number;
}

export interface CatalogStats {
  total: number;
  /** Records that were not objects or had no usable ID or status. They are counted, never silently dropped. */
  unreadable: number;
  byStatus: CountRow[];
  byCategory: CountRow[];
  topLevelAgencies: CountRow[];
  distinctTopLevelAgencies: number;
  distinctAgencies: number;
  fundingCategories: CountRow[];
  fundingInstruments: CountRow[];
  applicantTypes: CountRow[];
  applicantTypeCounts: { none: number; one: number; onlyOtherOrUnrestricted: number; nearlyEveryone: number };
  postedByMonth: CountRow[];
  awardCeiling: MoneySummary;
  awardFloor: MoneySummary;
  programFunding: MoneySummary;
  documents: DocumentStats;
  findings: Finding[];
  /** Newest `updated_at` seen, to show how fresh the data is. */
  newestUpdate: string | null;
}

const OTHER_TYPES = new Set(['other', 'unrestricted']);
/** The API has 17 applicant types; a listing with this many or more is open to practically everyone. */
const NEARLY_EVERYONE = 15;
const PLACEHOLDER_AFTER = '2030-12-31';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}/;
const HTML_TAG = /<\/?[a-z][a-z0-9]*(\s[^>]*)?>/i;
const HTML_ENTITY = /&(?:[a-z]{2,8}|#\d{1,6}|#x[0-9a-f]{1,6});/i;
const TOP_ROWS = 15;

type Obj = Record<string, unknown>;

const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function rows(map: Map<string, number>, limit?: number): CountRow[] {
  const all = [...map.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return limit === undefined ? all : all.slice(0, limit);
}

/** Median of a list of numbers (it is sorted in place). */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

class MoneyCollector {
  filled = 0;
  zero = 0;
  private positive: number[] = [];
  add(value: number | null): void {
    if (value === null) return;
    this.filled += 1;
    if (value === 0) this.zero += 1;
    else if (value > 0) this.positive.push(value);
  }
  summary(): MoneySummary {
    const med = median(this.positive);
    return {
      filled: this.filled,
      zero: this.zero,
      min: this.positive.length ? this.positive[0] : null,
      median: med,
      max: this.positive.length ? this.positive[this.positive.length - 1] : null,
    };
  }
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/\s+/g, ' ').trim();
}

export class StatsBuilder {
  private total = 0;
  private unreadable = 0;
  private readonly status = new Map<string, number>();
  private readonly category = new Map<string, number>();
  private readonly topAgency = new Map<string, number>();
  private readonly agencies = new Set<string>();
  private readonly fundingCategory = new Map<string, number>();
  private readonly instrument = new Map<string, number>();
  private readonly applicant = new Map<string, number>();
  private readonly postedMonth = new Map<string, number>();
  private readonly titles = new Set<string>();
  private readonly ceiling = new MoneyCollector();
  private readonly floor = new MoneyCollector();
  private readonly funding = new MoneyCollector();
  private newestUpdate: string | null = null;

  private applicantNone = 0;
  private applicantOne = 0;
  private applicantOnlyOther = 0;
  private applicantNearlyEveryone = 0;

  private posted = 0;
  private forecasted = 0;
  private postedNoClose = 0;
  private postedClosePassed = 0;
  private postedClosePlaceholder = 0;
  private forecastNoDate = 0;
  private forecastFiscalYear = 0;
  private descriptionFilled = 0;
  private descriptionHtml = 0;
  private descriptionEntity = 0;
  private purposeFilled = 0;
  private taglineFilled = 0;
  private eligibilityTextFilled = 0;
  private costSharingYes = 0;
  private costSharingUnknown = 0;
  private ceilingBelowFloor = 0;
  private repeatedTitle = 0;
  private agencyNameUntidy = 0;
  private categoryOnlyOther = 0;
  private fundingCategoryNone = 0;
  private assistanceListingFilled = 0;
  private versionMax = 0;
  private versionRevised = 0;

  private attachmentList = 0;
  private withDocuments = 0;
  private readonly documentsByStatus = new Map<string, number>();
  private totalDocuments = 0;
  private readonly documentType = new Map<string, number>();
  private mentionsNofo = 0;
  private withCompetition = 0;

  constructor(private readonly today: string) {}

  add(raw: unknown): void {
    if (!isObject(raw)) {
      this.unreadable += 1;
      return;
    }
    const status = text(raw.opportunity_status);
    if (!status || !text(raw.opportunity_id)) {
      this.unreadable += 1;
      return;
    }
    this.total += 1;
    bump(this.status, status);
    bump(this.category, text(raw.category) ?? 'none');

    const topCode = text(raw.top_level_agency_code) ?? 'unknown';
    const topName = (text(raw.top_level_agency_name) ?? '').trim();
    // The same code can appear with names that differ only by spaces; count by code, show the trimmed name.
    bump(this.topAgency, topName ? `${topName} (${topCode})` : topCode);
    this.agencies.add(text(raw.agency_code) ?? text(raw.agency) ?? 'unknown');
    for (const name of [text(raw.agency_name), text(raw.top_level_agency_name)]) {
      if (name !== null && name !== name.trim()) {
        this.agencyNameUntidy += 1;
        break;
      }
    }
    if (Array.isArray(raw.opportunity_assistance_listings) && raw.opportunity_assistance_listings.length > 0) {
      this.assistanceListingFilled += 1;
    }

    const title = text(raw.opportunity_title);
    if (title) {
      const key = normalizeTitle(title);
      if (this.titles.has(key)) this.repeatedTitle += 1;
      else this.titles.add(key);
    }
    if (text(raw.purpose_statement)) this.purposeFilled += 1;
    if (text(raw.tagline)) this.taglineFilled += 1;
    // The daily file has updated_at on the listing; a search hit only has the one inside `summary`.
    const updated = text(raw.updated_at) ?? text(isObject(raw.summary) ? raw.summary.updated_at : null);
    if (updated && (this.newestUpdate === null || updated > this.newestUpdate)) this.newestUpdate = updated;

    const s = isObject(raw.summary) ? raw.summary : {};
    this.addSummary(status, s);
    this.addDocuments(status, raw);
  }

  private addDocuments(status: string, raw: Obj): void {
    if (Array.isArray(raw.competitions) && raw.competitions.length > 0) this.withCompetition += 1;
    if (!Array.isArray(raw.attachments)) return;
    this.attachmentList += 1;
    let counted = 0;
    let nofo = false;
    for (const item of raw.attachments) {
      if (!isObject(item)) continue;
      counted += 1;
      // "application/pdf; charset=UTF-8" and "application/pdf" are the same type.
      bump(this.documentType, (text(item.mime_type) ?? 'unknown').split(';')[0].trim().toLowerCase() || 'unknown');
      if (NOFO_NAME.test(text(item.file_name) ?? '') || NOFO_NAME.test(text(item.file_description) ?? '')) nofo = true;
    }
    this.totalDocuments += counted;
    if (counted > 0) {
      this.withDocuments += 1;
      bump(this.documentsByStatus, status);
    }
    if (nofo) this.mentionsNofo += 1;
  }

  private addSummary(status: string, s: Obj): void {
    const isForecast = status === 'forecasted';
    if (status === 'posted') this.posted += 1;
    if (isForecast) this.forecasted += 1;

    const ceiling = num(s.award_ceiling);
    const floor = num(s.award_floor);
    this.ceiling.add(ceiling);
    this.floor.add(floor);
    this.funding.add(num(s.estimated_total_program_funding));
    if (ceiling !== null && floor !== null && ceiling > 0 && ceiling < floor) this.ceilingBelowFloor += 1;

    const description = text(s.summary_description);
    if (description && description.trim()) {
      this.descriptionFilled += 1;
      if (HTML_TAG.test(description)) this.descriptionHtml += 1;
      if (HTML_ENTITY.test(description)) this.descriptionEntity += 1;
    }
    if (text(s.applicant_eligibility_description)?.trim()) this.eligibilityTextFilled += 1;

    if (s.is_cost_sharing === true) this.costSharingYes += 1;
    else if (s.is_cost_sharing !== false) this.costSharingUnknown += 1;

    const applicantTypes = strings(s.applicant_types);
    for (const type of applicantTypes) bump(this.applicant, type);
    if (applicantTypes.length === 0) this.applicantNone += 1;
    else if (applicantTypes.every((t) => OTHER_TYPES.has(t))) this.applicantOnlyOther += 1;
    else if (applicantTypes.length >= NEARLY_EVERYONE) this.applicantNearlyEveryone += 1;
    if (applicantTypes.length === 1) this.applicantOne += 1;

    const categories = strings(s.funding_categories);
    for (const category of categories) bump(this.fundingCategory, category);
    if (categories.length === 0) this.fundingCategoryNone += 1;
    else if (categories.every((c) => c === 'other')) this.categoryOnlyOther += 1;
    for (const instrument of strings(s.funding_instruments)) bump(this.instrument, instrument);

    const postDate = text(s.post_date);
    if (postDate && DATE_PATTERN.test(postDate)) bump(this.postedMonth, postDate.slice(0, 7));

    const closeDate = text(s.close_date);
    if (status === 'posted') {
      if (!closeDate) this.postedNoClose += 1;
      else if (DATE_PATTERN.test(closeDate)) {
        const day = closeDate.slice(0, 10);
        if (day > PLACEHOLDER_AFTER) this.postedClosePlaceholder += 1;
        else if (day < this.today) this.postedClosePassed += 1;
      }
    }
    if (isForecast) {
      const forecastClose = text(s.forecasted_close_date);
      const forecastPost = text(s.forecasted_post_date);
      if (!forecastClose && !forecastPost) this.forecastNoDate += 1;
      if (num(s.fiscal_year) !== null) this.forecastFiscalYear += 1;
    }

    const version = num(s.version_number);
    if (version !== null) {
      if (version > this.versionMax) this.versionMax = version;
      if (version > 1) this.versionRevised += 1;
    }
  }

  result(): CatalogStats {
    const n = this.total;
    const byAgency = rows(this.topAgency);
    const top = byAgency[0];
    const finding = (id: string, title: string, count: number, of: number, note: string): Finding => ({ id, title, count, of, note });

    const findings: Finding[] = [
      finding(
        'agency-concentration',
        top ? `One agency owns the most listings: ${top.key}` : 'Agency concentration',
        top?.count ?? 0,
        n,
        'A keyword search across every agency is dominated by this one. Search words need extra signals, or a filter.'
      ),
      finding(
        'description-html',
        'Descriptions contain HTML markup',
        this.descriptionHtml,
        this.descriptionFilled,
        'The description is HTML, not plain text. It must be stripped or sanitized before it is shown or searched; never insert it into a page as it is.'
      ),
      finding(
        'description-entities',
        'Descriptions contain HTML entities such as &amp;',
        this.descriptionEntity,
        this.descriptionFilled,
        'Entities have to be decoded before text matching, or words with them will not match.'
      ),
      finding(
        'applicant-only-other',
        'Applicant type lists only "other" or "unrestricted"',
        this.applicantOnlyOther,
        n,
        'A filter on one applicant type drops these, although many of them are open to the applicant. The Find grants search also lets them through.'
      ),
      finding(
        'applicant-everyone',
        `Applicant type lists ${NEARLY_EVERYONE} or more of the 17 types`,
        this.applicantNearlyEveryone,
        n,
        'In practice this means everyone, so the list says little about who is really eligible.'
      ),
      finding(
        'applicant-none',
        'No applicant type listed at all',
        this.applicantNone,
        n,
        'Eligibility is unknown from the data; the notice itself has to be read.'
      ),
      finding(
        'ceiling-empty',
        'No award ceiling given',
        n - this.ceiling.filled,
        n,
        'The maximum award cannot be used to compare a project with the listing for these.'
      ),
      finding(
        'ceiling-zero',
        'Award ceiling is exactly 0',
        this.ceiling.zero,
        n,
        'A ceiling of 0 almost always means "not stated", not "nothing to award". Treat it as unknown.'
      ),
      finding(
        'ceiling-below-floor',
        'Award ceiling is below the award floor',
        this.ceilingBelowFloor,
        n,
        'These two fields contradict each other; do not use them to rule a listing in or out.'
      ),
      finding(
        'posted-no-close',
        'Open listing with no close date',
        this.postedNoClose,
        this.posted,
        'Rolling or open-ended. A "closing soon" filter will not find these.'
      ),
      finding(
        'posted-close-passed',
        'Listed as open but its close date has already passed',
        this.postedClosePassed,
        this.posted,
        'The status is not always up to date. Check the close date as well as the status.'
      ),
      finding(
        'close-placeholder',
        `Open listing whose close date is after ${PLACEHOLDER_AFTER.slice(0, 4)}`,
        this.postedClosePlaceholder,
        this.posted,
        'Far-future close dates (some in 2099) are placeholders, not real deadlines.'
      ),
      finding(
        'forecast-no-date',
        'Forecast with no forecasted post or close date',
        this.forecastNoDate,
        this.forecasted,
        'A forecast with no dates gives no hint of when it will open.'
      ),
      finding(
        'purpose-empty',
        'Purpose statement is empty',
        n - this.purposeFilled,
        n,
        'If this is every listing, the field is never used and the description is the only text to read.'
      ),
      finding(
        'tagline-empty',
        'Tagline is empty',
        n - this.taglineFilled,
        n,
        'If this is every listing, the field is never used.'
      ),
      finding(
        'category-only-other',
        'Funding category is only "other"',
        this.categoryOnlyOther,
        n,
        'Categories are coarse. "Other" says nothing about the kind of project funded.'
      ),
      finding(
        'category-none',
        'No funding category at all',
        this.fundingCategoryNone,
        n,
        'A category filter would miss these.'
      ),
      finding(
        'cost-sharing-unknown',
        'Cost sharing not stated',
        this.costSharingUnknown,
        n,
        'Neither required nor not required: unknown. A cost-sharing filter drops these.'
      ),
      finding(
        'title-repeated',
        'Title already seen on another listing',
        this.repeatedTitle,
        n,
        'Earlier or parallel editions of the same program. The same program can appear again under a new ID each year.'
      ),
      finding(
        'agency-name-untidy',
        'Agency name has stray spaces',
        this.agencyNameUntidy,
        n,
        'Compare agency codes, not names, and trim names before showing them.'
      ),
      finding(
        'eligibility-text',
        'Plain-text eligibility explanation is filled',
        this.eligibilityTextFilled,
        n,
        'A free-text account of who may apply. It is often more informative than the applicant-type list.'
      ),
      finding(
        'no-documents',
        'Listing has no documents attached',
        this.attachmentList - this.withDocuments,
        this.attachmentList,
        'The API lists no NOFO or other file for these (forecasts usually have none). What the API lists is not a guarantee that nothing exists elsewhere, for example on the agency site.'
      ),
      finding(
        'nofo-name',
        'No attached file is named like a NOFO',
        this.attachmentList - this.mentionsNofo,
        this.attachmentList,
        'Counted from file names and descriptions that mention "NOFO" or "notice of funding", because the API gives no document type. The notice may still be attached under another name.'
      ),
      finding(
        'revised',
        'Listing has been revised at least once',
        this.versionRevised,
        n,
        `Highest version number seen: ${this.versionMax}. A revised listing may differ from what was first posted.`
      ),
    ];

    return {
      total: n,
      unreadable: this.unreadable,
      byStatus: rows(this.status),
      byCategory: rows(this.category),
      topLevelAgencies: byAgency.slice(0, TOP_ROWS),
      distinctTopLevelAgencies: this.topAgency.size,
      distinctAgencies: this.agencies.size,
      fundingCategories: rows(this.fundingCategory),
      fundingInstruments: rows(this.instrument),
      applicantTypes: rows(this.applicant),
      applicantTypeCounts: {
        none: this.applicantNone,
        one: this.applicantOne,
        onlyOtherOrUnrestricted: this.applicantOnlyOther,
        nearlyEveryone: this.applicantNearlyEveryone,
      },
      postedByMonth: rows(this.postedMonth).sort((a, b) => a.key.localeCompare(b.key)),
      awardCeiling: this.ceiling.summary(),
      awardFloor: this.floor.summary(),
      programFunding: this.funding.summary(),
      documents: {
        withList: this.attachmentList,
        withDocuments: this.withDocuments,
        withDocumentsByStatus: rows(this.documentsByStatus),
        totalDocuments: this.totalDocuments,
        byDeclaredType: rows(this.documentType),
        mentionsNofo: this.mentionsNofo,
        withCompetition: this.withCompetition,
      },
      findings,
      newestUpdate: this.newestUpdate,
    };
  }
}

/** Convenience for a list already in memory. */
export function computeStats(records: Iterable<unknown>, today: string): CatalogStats {
  const builder = new StatsBuilder(today);
  for (const record of records) builder.add(record);
  return builder.result();
}
