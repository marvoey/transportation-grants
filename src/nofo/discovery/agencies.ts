import type { AgencyRecord } from '../simpler/agencies.js';
import type { AgencyListSource } from '../simpler/source.js';
import type { ResolvedAgency } from './schemas.js';

/**
 * Matches an agency the applicant named to the code the Simpler.Grants.gov filter uses. The list comes from the API
 * itself (POST /v1/agencies/search), so no agency is named in this code. A name that matches more than one agency and
 * cannot be told apart is refused rather than guessed.
 */

const normalize = (text: string): string =>
  ` ${text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

export type AgencyResolution = { agency: ResolvedAgency } | { reason: string };

export function resolveAgency(name: string, list: readonly AgencyRecord[]): AgencyResolution {
  const wanted = normalize(name);
  if (wanted.trim().length < 2) return { reason: 'no agency name' };
  if (list.length === 0) return { reason: 'the agency list could not be loaded' };

  const code = (a: AgencyRecord): string => normalize(a.code);
  const rules: Array<(a: AgencyRecord) => boolean> = [
    (a) => code(a) === wanted, // "DOE"
    (a) => normalize(a.name) === wanted, // "Department of Energy"
    (a) => a.code.includes('-') && normalize(a.code.slice(a.code.lastIndexOf('-') + 1)) === wanted, // the end of a sub-agency code: "ABC" for "XYZ-ABC"
    (a) => wanted.trim().length >= 4 && normalize(a.name).includes(wanted), // a whole-word phrase inside the listed name
  ];

  for (const rule of rules) {
    let matches = list.filter(rule);
    if (matches.length === 0) continue;
    if (matches.length > 1) {
      const open = matches.filter((a) => a.hasOpenListings);
      if (open.length > 0) matches = open;
    }
    if (matches.length > 1) {
      const tops = matches.filter((a) => a.topLevelCode === null);
      if (tops.length === 1) matches = tops;
    }
    if (matches.length > 1) return { reason: `"${name}" matches ${matches.length} agencies` };
    const a = matches[0];
    return { agency: { code: a.code, name: a.name.slice(0, 300), level: a.topLevelCode === null ? 'top' : 'sub' } };
  }
  return { reason: `no agency named "${name}" was found` };
}

/** The agency list, kept for a while so each search does not ask for it again. A failure is not cached and gives an empty list. */
export class AgencyDirectory {
  private cached: { at: number; list: AgencyRecord[] } | null = null;

  constructor(
    private readonly source: AgencyListSource,
    private readonly ttlMs = 6 * 60 * 60 * 1000,
    private readonly clock: () => number = Date.now
  ) {}

  async all(): Promise<AgencyRecord[]> {
    if (this.cached && this.clock() - this.cached.at < this.ttlMs) return this.cached.list;
    try {
      const list = await this.source.listAgencies();
      if (list.length > 0) this.cached = { at: this.clock(), list };
      return list;
    } catch {
      return [];
    }
  }
}
