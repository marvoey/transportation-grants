import { dollarAmountsIn } from '../extraction/check-values.js';
import type { AgencyRecord } from '../simpler/agencies.js';
import { resolveAgency } from './agencies.js';
import {
  FUNDING_CATEGORIES,
  FUNDING_INSTRUMENTS,
  OPPORTUNITY_APPLICANT_TYPES,
  ProfileFiltersSchema,
  type DateWindow,
  type ProfileFilters,
  type Range,
} from './schemas.js';

/**
 * Checks the filters a model proposed against the applicant's own words. The model proposes; code keeps a filter
 * only when its quote is really in what the applicant wrote and its numbers and dates are in that quote. Code does not
 * check that the model read the words correctly, which is why every filter is shown to the applicant with its quote.
 */

type Wire = Record<string, unknown>;

export interface VerifyFiltersInput {
  /** The model's filter statements (a list), or the same filters grouped by kind (an object). */
  wire: unknown;
  /** True when the quote appears in the applicant's own messages. */
  quoteOk: (quote: string) => boolean;
  /** The Simpler.Grants.gov agency list, when it could be loaded. */
  agencies?: readonly AgencyRecord[];
  /** Today, for dates written without a year. */
  now?: Date;
}

const asArray = (v: unknown): Wire[] => (Array.isArray(v) ? v.filter((x): x is Wire => typeof x === 'object' && x !== null) : []);
const asObject = (v: unknown): Wire => (typeof v === 'object' && v !== null ? (v as Wire) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const cut = (quote: string): string => quote.slice(0, 1000);

// ---------------------------------------------------------------------------
// Numbers and dates that must be in the quote
// ---------------------------------------------------------------------------

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60, ninety: 90,
};
const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };

/** "30 days", "two weeks", "3 months", "a year": the number of days each phrase in the quote stands for. */
export function daysIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.toLowerCase().matchAll(/\b(\d+|[a-z]+)[\s-]+(day|week|month|year)s?\b/g)) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
    if (n) out.push(n * UNIT_DAYS[m[2]]);
  }
  return out;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const pad = (n: number): string => String(n).padStart(2, '0');

/** Dates written in the quote, as YYYY-MM-DD ("March 1, 2027", "3/1/2027", "2027-03-01"). A missing year is left as 0. */
export function datesIn(text: string): Array<{ y: number; m: number; d: number }> {
  const out: Array<{ y: number; m: number; d: number }> = [];
  const lower = text.toLowerCase();
  for (const m of lower.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.push({ y: +m[1], m: +m[2], d: +m[3] });
  for (const m of lower.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) out.push({ y: +m[3], m: +m[1], d: +m[2] });
  const names = MONTHS.map((n) => n.slice(0, 3)).join('|');
  for (const m of lower.matchAll(new RegExp(`\\b(${names})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, 'g'))) {
    out.push({ y: m[3] ? +m[3] : 0, m: MONTHS.findIndex((n) => n.startsWith(m[1])) + 1, d: +m[2] });
  }
  return out;
}

function dateSupported(iso: string, quote: string, now: Date): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const y = +m[1];
  const mo = +m[2];
  const d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  return datesIn(quote).some((q) => q.m === mo && q.d === d && (q.y === y || (q.y === 0 && y >= now.getFullYear() && y <= now.getFullYear() + 2)));
}

function countsIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.toLowerCase().matchAll(/\b(\d[\d,]*)\b|\b([a-z]+)\b/g)) {
    if (m[1]) out.push(Number(m[1].replace(/,/g, '')));
    else if (m[2] && NUMBER_WORDS[m[2]] && m[2] !== 'a' && m[2] !== 'an') out.push(NUMBER_WORDS[m[2]]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

/**
 * Groups the model's flat list of statements ({ kind, value, min, max, withinDays, from, to, quote }) into the shape the
 * checks below read. An unknown kind is ignored; for a filter that can only be set once, the first statement wins.
 */
export function groupStatements(statements: unknown): Wire {
  const out: Wire = { agencies: [], fundingInstruments: [], applicantTypes: [], fundingCategories: [], assistanceListings: [] };
  const lists: Record<string, string> = { fundingInstrument: 'fundingInstruments', applicantType: 'applicantTypes', fundingCategory: 'fundingCategories', assistanceListing: 'assistanceListings' };
  const ranges = ['awardFloor', 'awardCeiling', 'totalProgramFunding', 'expectedAwards'];
  for (const item of asArray(statements)) {
    const kind = str(item.kind);
    const quote = str(item.quote);
    if (kind === 'agency') (out.agencies as Wire[]).push({ name: str(item.value), quote });
    else if (lists[kind]) (out[lists[kind]] as Wire[]).push({ value: str(item.value), quote });
    else if (kind === 'costSharing' && out.costSharing === undefined) out.costSharing = { present: true, value: str(item.value), quote };
    else if ((kind === 'postDate' || kind === 'closeDate') && out[kind] === undefined) out[kind] = { present: true, withinDays: num(item.withinDays), from: str(item.from), to: str(item.to), quote };
    else if (ranges.includes(kind) && out[kind] === undefined) out[kind] = { present: true, min: num(item.min), max: num(item.max), quote };
  }
  return out;
}

export function verifyFilters(input: VerifyFiltersInput): { filters: ProfileFilters | undefined; rejected: string[] } {
  const { quoteOk, agencies } = input;
  const now = input.now ?? new Date();
  const rejected: string[] = [];
  const wire = Array.isArray(input.wire) ? groupStatements(input.wire) : asObject(input.wire);
  const out: Record<string, unknown> = { agencies: [], fundingInstruments: [], applicantTypes: [], fundingCategories: [], assistanceListings: [] };

  const goodQuote = (name: string, raw: unknown): string | null => {
    const quote = str(raw);
    if (!quoteOk(quote)) {
      rejected.push(`${name}: no verbatim quote from the applicant`);
      return null;
    }
    return cut(quote);
  };

  // --- lists of enumerated values -------------------------------------------------------
  const enumList = <T extends string>(key: string, name: string, allowed: readonly T[], extraCheck?: (quote: string) => boolean): void => {
    const seen = new Set<string>();
    for (const item of asArray(wire[key])) {
      const value = str(item.value);
      if (!(allowed as readonly string[]).includes(value) || seen.has(value)) continue;
      const quote = goodQuote(name, item.quote);
      if (!quote) continue;
      if (extraCheck && !extraCheck(quote)) {
        rejected.push(`${name}: the quote does not mention it`);
        continue;
      }
      seen.add(value);
      (out[key] as unknown[]).push({ value, quote });
    }
  };
  enumList('fundingInstruments', 'fundingInstrument', FUNDING_INSTRUMENTS, (q) => /grant|cooperative|contract|procure|award/i.test(q));
  enumList('applicantTypes', 'applicantType', OPPORTUNITY_APPLICANT_TYPES);
  enumList('fundingCategories', 'fundingCategory', FUNDING_CATEGORIES);

  // --- agencies: the name must resolve to a real agency code -----------------------------
  const seenAgency = new Set<string>();
  for (const item of asArray(wire.agencies)) {
    const name = str(item.name);
    if (!name) continue;
    const quote = goodQuote('agency', item.quote);
    if (!quote) continue;
    if (!quoteOk(name)) {
      rejected.push('agency: the agency name is not in the applicant\'s words');
      continue;
    }
    const resolved = resolveAgency(name, agencies ?? []);
    if ('reason' in resolved) {
      rejected.push(`agency: ${resolved.reason}`);
      continue;
    }
    if (seenAgency.has(resolved.agency.code)) continue;
    seenAgency.add(resolved.agency.code);
    (out.agencies as unknown[]).push({ value: resolved.agency, quote });
  }

  // --- cost sharing ----------------------------------------------------------------------
  const cost = asObject(wire.costSharing);
  if (cost.present === true && (cost.value === 'required' || cost.value === 'not_required')) {
    const quote = goodQuote('costSharing', cost.quote);
    if (quote && /match|cost[\s-]?shar|share of|non-?federal/i.test(quote)) out.costSharing = { value: cost.value === 'required', quote };
    else if (quote) rejected.push('costSharing: the quote does not mention matching or cost sharing');
  }

  // --- dates -----------------------------------------------------------------------------
  const dateFilter = (key: 'postDate' | 'closeDate'): void => {
    const item = asObject(wire[key]);
    if (item.present !== true) return;
    const quote = goodQuote(key, item.quote);
    if (!quote) return;
    const window: DateWindow = {} as DateWindow;
    const days = num(item.withinDays);
    if (days > 0) {
      if (daysIn(quote).includes(days)) window.withinDays = Math.round(days);
      else rejected.push(`${key}: the number of days is not in the quote`);
    }
    for (const bound of ['from', 'to'] as const) {
      const iso = str(item[bound]);
      if (!iso) continue;
      if (dateSupported(iso, quote, now)) window[bound] = iso;
      else rejected.push(`${key}: the ${bound} date is not in the quote`);
    }
    if (Object.keys(window).length > 0) out[key] = { value: window, quote };
  };
  dateFilter('postDate');
  dateFilter('closeDate');

  // --- ranges ----------------------------------------------------------------------------
  const rangeFilter = (key: 'awardFloor' | 'awardCeiling' | 'totalProgramFunding' | 'expectedAwards', money: boolean): void => {
    const item = asObject(wire[key]);
    if (item.present !== true) return;
    const quote = goodQuote(key, item.quote);
    if (!quote) return;
    const found = money ? dollarAmountsIn(quote) : countsIn(quote);
    const supported = (v: number): boolean => found.some((a) => Math.abs(a - v) < 0.5);
    const range: Range = {} as Range;
    for (const bound of ['min', 'max'] as const) {
      const v = num(item[bound]);
      if (v <= 0) continue;
      if (supported(v)) range[bound] = v;
      else rejected.push(`${key}: the ${bound} number is not in the quote`);
    }
    if (range.min !== undefined || range.max !== undefined) out[key] = { value: range, quote };
  };
  rangeFilter('awardFloor', true);
  rangeFilter('awardCeiling', true);
  rangeFilter('totalProgramFunding', true);
  rangeFilter('expectedAwards', false);

  // --- assistance listing numbers (for example 20.205) -----------------------------------
  const seenAln = new Set<string>();
  for (const item of asArray(wire.assistanceListings)) {
    const value = str(item.value);
    const quote = /^\d{2}\.\d{3}$/.test(value) ? goodQuote('assistanceListing', item.quote) : null;
    if (!quote || seenAln.has(value)) continue;
    if (!quote.includes(value)) {
      rejected.push('assistanceListing: the number is not in the quote');
      continue;
    }
    seenAln.add(value);
    (out.assistanceListings as unknown[]).push({ value, quote });
  }

  const parsed = ProfileFiltersSchema.safeParse(out);
  if (!parsed.success) {
    rejected.push('filters: did not fit the expected shape');
    return { filters: undefined, rejected };
  }
  const f = parsed.data;
  const any =
    f.agencies.length + f.fundingInstruments.length + f.applicantTypes.length + f.fundingCategories.length + f.assistanceListings.length > 0 ||
    f.costSharing || f.postDate || f.closeDate || f.awardFloor || f.awardCeiling || f.totalProgramFunding || f.expectedAwards;
  return { filters: any ? f : undefined, rejected };
}
