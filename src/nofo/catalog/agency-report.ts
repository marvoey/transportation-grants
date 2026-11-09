import { z } from 'zod';
import { SimplerApiError } from '../simpler/client.js';
import type { CountRow } from './stats.js';

/**
 * Turns the response of POST /v1/agencies/search into what the Agencies page explains: how many agencies came back,
 * how they are organised, how much of the list is usable, and one entry exactly as the API sent it.
 *
 * Only counts, agency codes and agency names are produced (public data), plus two sample entries with long text
 * trimmed. Nothing from the request, the key or the headers is ever part of it.
 */

export interface AgencyRow {
  code: string;
  name: string;
  /** The parent's code; null for a top-level agency. */
  parent: string | null;
  /** The listing statuses the agency has right now (posted, forecasted, closed, archived). */
  statuses: string[];
  /** True when it has at least one posted or forecasted listing. */
  hasOpenListings: boolean;
}

export interface ParentSummary {
  code: string;
  name: string;
  subAgencies: number;
  subAgenciesWithOpenListings: number;
  hasOpenListings: boolean;
}

export interface AgencyReport {
  /** Entries in the response, test agencies included. */
  returned: number;
  /** Entries that did not have the fields needed (a code and a name). They are counted, never dropped silently. */
  unreadable: number;
  testAgencies: number;
  /** Agencies kept: returned minus unreadable minus test agencies. */
  usable: number;
  topLevel: number;
  subAgencies: number;
  withOpenListings: number;
  topLevelWithOpenListings: number;
  /** The API's own count of agencies, when the response gave one. */
  apiTotalRecords: number | null;
  /** How many levels deep a code goes: `XYZ` is 1, `XYZ-ABC` is 2. */
  depth: CountRow[];
  /** How many agencies have listings in each status. An agency can be in several. */
  statuses: CountRow[];
  /** The top-level agencies with the most sub-agencies. */
  largestParents: ParentSummary[];
  /** Names that need care when matching. */
  names: { withStraySpaces: number; allCapitals: number; sharedBySeveral: number };
  /** The first top-level and the first sub-agency that has open listings, as the API sent them (long text trimmed). */
  samples: unknown[];
  /** Every usable agency, by code, for the table. */
  agencies: AgencyRow[];
}

const ItemSchema = z
  .object({
    agency_code: z.string().min(1),
    agency_name: z.string().min(1),
    is_test_agency: z.boolean().nullish(),
    opportunity_statuses: z.array(z.string()).nullish(),
    top_level_agency: z.object({ agency_code: z.string().min(1) }).passthrough().nullish(),
  })
  .passthrough();

const EnvelopeSchema = z
  .object({
    data: z.array(z.unknown()),
    pagination_info: z.object({ total_records: z.number().int().nonnegative().nullish() }).passthrough().nullish(),
  })
  .passthrough();

const OPEN = new Set(['posted', 'forecasted']);
const LARGEST = 10;
const SAMPLE_TEXT = 200;

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

const rows = (map: Map<string, number>): CountRow[] =>
  [...map.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'en', { numeric: true }));

/** A copy of a value with every long string cut short, so a sample stays readable and small. */
function trimStrings(value: unknown): unknown {
  if (typeof value === 'string') return value.length > SAMPLE_TEXT ? `${value.slice(0, SAMPLE_TEXT)}…` : value;
  if (Array.isArray(value)) return value.map(trimStrings);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, trimStrings(v)]));
  return value;
}

export function buildAgencyReport(json: unknown): AgencyReport {
  const envelope = EnvelopeSchema.safeParse(json);
  if (!envelope.success) throw new SimplerApiError('malformed_response', 'Simpler.Grants.gov agency list did not match the expected shape.');

  const agencies: AgencyRow[] = [];
  const rawByCode = new Map<string, unknown>();
  let unreadable = 0;
  let testAgencies = 0;
  let withStraySpaces = 0;

  for (const item of envelope.data.data) {
    const parsed = ItemSchema.safeParse(item);
    if (!parsed.success) {
      unreadable += 1;
      continue;
    }
    if (parsed.data.is_test_agency) {
      testAgencies += 1;
      continue;
    }
    const statuses = parsed.data.opportunity_statuses ?? [];
    // Checked on the name as the API sent it: the row below keeps the trimmed name.
    if (/^\s|\s$|\s{2,}/.test(parsed.data.agency_name)) withStraySpaces += 1;
    agencies.push({
      code: parsed.data.agency_code,
      name: parsed.data.agency_name.trim(),
      parent: parsed.data.top_level_agency?.agency_code ?? null,
      statuses,
      hasOpenListings: statuses.some((s) => OPEN.has(s)),
    });
    rawByCode.set(parsed.data.agency_code, item);
  }
  agencies.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));

  const depth = new Map<string, number>();
  const statusCounts = new Map<string, number>();
  const parents = new Map<string, ParentSummary>();
  const nameUse = new Map<string, number>();
  let allCapitals = 0;

  for (const a of agencies) {
    bump(depth, String(a.code.split('-').length));
    for (const s of new Set(a.statuses)) bump(statusCounts, s);
    bump(nameUse, a.name.toLowerCase().replace(/\s+/g, ' '));
    if (/[A-Z]/.test(a.name) && a.name === a.name.toUpperCase()) allCapitals += 1;
    if (a.parent === null) parents.set(a.code, { code: a.code, name: a.name, subAgencies: 0, subAgenciesWithOpenListings: 0, hasOpenListings: a.hasOpenListings });
  }
  for (const a of agencies) {
    if (a.parent === null) continue;
    const parent = parents.get(a.parent);
    if (!parent) continue;
    parent.subAgencies += 1;
    if (a.hasOpenListings) parent.subAgenciesWithOpenListings += 1;
  }

  const topLevel = agencies.filter((a) => a.parent === null);
  const firstTop = topLevel.find((a) => a.hasOpenListings) ?? topLevel[0];
  const firstSub = agencies.find((a) => a.parent !== null && a.hasOpenListings);
  const samples = [firstTop, firstSub].filter((a): a is AgencyRow => Boolean(a)).map((a) => trimStrings(rawByCode.get(a.code)));

  return {
    returned: envelope.data.data.length,
    unreadable,
    testAgencies,
    usable: agencies.length,
    topLevel: topLevel.length,
    subAgencies: agencies.length - topLevel.length,
    withOpenListings: agencies.filter((a) => a.hasOpenListings).length,
    topLevelWithOpenListings: topLevel.filter((a) => a.hasOpenListings).length,
    apiTotalRecords: envelope.data.pagination_info?.total_records ?? null,
    depth: rows(depth),
    statuses: rows(statusCounts),
    largestParents: [...parents.values()].sort((a, b) => b.subAgencies - a.subAgencies || a.code.localeCompare(b.code)).slice(0, LARGEST),
    names: { withStraySpaces, allCapitals, sharedBySeveral: [...nameUse.values()].filter((n) => n > 1).length },
    samples,
    agencies,
  };
}
