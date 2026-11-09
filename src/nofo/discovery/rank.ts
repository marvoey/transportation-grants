import type { SearchCandidate } from '../simpler/search.js';
import { simplerOpportunityUrl } from '../simpler/urls.js';
import { detectProjectTypes, hasProjectSignal } from './profile.js';
import { filtersOf, hasNamedFilters } from './filters.js';
import { PROJECT_TYPE_LABELS, type DiscoveryApplicantType, type ProjectProfile, type ProjectType, type ScoredListing, type ShortlistItem } from './schemas.js';

/**
 * Transparent ranking. No model is involved: every score comes from a listed signal, and every line
 * shown to the user ("why it may fit", "watch out") is written here from API fields. Filters the applicant named are sent
 * to the API (see filters.ts); the signals here also score them, so that when the fallback search leaves an unreliable
 * filter out, a listing that fits it still ranks higher.
 */

const GENERIC_TERMS = new Set(['infrastructure']);

/** Words that show a listing is about transportation. The project's own word ("bridge") is left out on purpose: it also names research programs. */
const TRANSPORT_CONTEXT =
  /\b(transportation|highways?|roads?|roadways?|transit|rail|railroads?|railways?|bus|buses|traffic|airports?|aviation|ports?|freight|bicycles?|pedestrians?|crossings?|corridors?|mobility|vehicles?|motor|streets?)\b/i;
/** Project types that are a whole mode or topic of their own. Roadway, safety, planning and technology cut across modes, so they are not here. */
const MODE_SPECIFIC = new Set<ProjectType>(['transit', 'rail', 'freight_port', 'aviation', 'bike_ped', 'wildlife_connectivity']);
const DAY_MS = 24 * 60 * 60 * 1000;

const APPLICANT_API_TYPES: Record<DiscoveryApplicantType, string[]> = {
  state: ['state_governments'],
  county: ['county_governments'],
  city_or_township: ['city_or_township_governments'],
  special_district: ['special_district_governments'],
  tribal: ['federally_recognized_native_american_tribal_governments', 'other_native_american_tribal_organizations'],
  mpo: [],
  other: [],
};

const APPLICANT_LABELS: Record<DiscoveryApplicantType, string> = {
  state: 'state governments',
  county: 'county governments',
  city_or_township: 'city or township governments',
  special_district: 'special district governments',
  tribal: 'tribal governments',
  mpo: 'metropolitan planning organizations',
  other: 'your organization type',
};

export interface Ranked {
  candidate: SearchCandidate;
  score: number;
  match: 'likely' | 'weaker';
  historical: boolean;
  why: string[];
  watch: string[];
  family: string;
  /** A program for a different mode than the project's (rail, port, ...). Never used to pad the list. */
  modeConflict: boolean;
  /** Every signal that changed the score, in the order it was applied. The points add up to `score`. */
  parts: Array<{ label: string; points: number }>;
  /**
   * Whether there is a real reason to show it: a project word matched, it is in a category the applicant named, or the
   * applicant named filters (every listing the searches returned passed them), or there was nothing to match on at all.
   * Open status and timing alone are not a reason.
   */
  relevant: boolean;
}

export interface RankOptions {
  profile: ProjectProfile;
  now: Date;
}

export const money = (n: number): string => {
  if (n >= 1e9) return `$${+(n / 1e9).toFixed(2)} billion`;
  if (n >= 1e6) return `$${+(n / 1e6).toFixed(1)} million`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${Math.round(n)}`;
};

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The word, or a simple form of it (plural, "-ed", "-ing", "resilient" for "resilience"), as a whole word. It is not a
 * prefix match: that made "transit" find "transition" and "transport" find "transporters".
 */
function wordPattern(word: string): string {
  const w = escapeRe(word);
  if (/(ce)$/.test(word) && word.length > 5) return `${escapeRe(word.slice(0, -2))}(?:ce|cy|t)`;
  if (/y$/.test(word) && word.length > 3) return `${escapeRe(word.slice(0, -1))}(?:y|ies)`;
  return `${w}(?:s|es|ed|ing)?`;
}

/** Every word of the term appears (as a whole word, in a simple form) in the text. */
function termHits(term: string, text: string): boolean {
  return term.split(' ').every((word) => new RegExp(`\\b${wordPattern(word)}\\b`, 'i').test(text));
}

function parseDay(value: string | null): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

const isHistorical = (status: string): boolean => status === 'closed' || status === 'archived';

/** Program "family" so earlier editions (the same title with a different fiscal year) of one program fold into one entry. */
export function familyKey(title: string | null): string {
  return (title ?? '')
    .toLowerCase()
    // "2025-26", "FYs 2024 through 2026", "Fiscal Years 2024 and 2026": the whole year range goes.
    .replace(/\b(fys?|fiscal years?)\s*'?\d{2,4}(\s*(-|–|through|thru|to|and)\s*(fys?\s*)?'?\d{2,4})*\b/g, ' ')
    .replace(/\b(19|20)\d{2}\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** With no words and no named filter nothing can be matched on, so every listing is equally (un)related and the list is simply the soonest-closing open ones. */
const relevant0 = (termMatched: boolean, categoryMatch: boolean, profile: ProjectProfile): boolean => termMatched || categoryMatch || hasNamedFilters(profile) || !hasProjectSignal(profile);

export function scoreCandidate(candidate: SearchCandidate, options: RankOptions): Ranked {
  const { profile, now } = options;
  const why: string[] = [];
  const watch: string[] = [];
  let score = 0;
  const parts: Array<{ label: string; points: number }> = [];
  const add = (points: number, label: string): void => {
    score += points;
    parts.push({ label, points });
  };

  const title = candidate.title ?? '';
  const body = [candidate.purpose, candidate.description].filter(Boolean).join(' ');
  const historical = isHistorical(candidate.status);

  // --- Mode-specific programs (aviation, rail, port, transit...) that are not the user's mode ---
  // A broad word such as "infrastructure" appears in many titles; without this, an airport-tower or
  // port program would look as good for a bridge as a bridge program does.
  const userTypes: ProjectType[] = profile.projectTypes.map((t) => t.value).filter((t) => t !== 'other');
  const candidateModes = detectProjectTypes(`${title} ${candidate.agencyName ?? ''}`);
  const modeConflicts =
    userTypes.length > 0 && !userTypes.some((t) => candidateModes.includes(t))
      ? candidateModes.filter((m) => MODE_SPECIFIC.has(m) && !userTypes.includes(m))
      : [];
  if (modeConflicts.length > 0) {
    add(-12, 'Program is for a different mode than your project');
    watch.push(`Focused on ${modeConflicts.map((m) => PROJECT_TYPE_LABELS[m].toLowerCase()).join(' / ')}, which is not what you described`);
  }

  // --- Text match: the main relevance signal -------------------------------------------------
  let termMatched = false;
  let specificMatched = false;
  for (const term of profile.terms) {
    const generic = GENERIC_TERMS.has(term);
    if (termHits(term, title)) {
      add(generic ? 4 : 12, `“${term}” in the title`);
      termMatched = true;
      if (!generic) specificMatched = true;
      why.push(`"${term}" appears in the title`);
    } else if (body && termHits(term, body)) {
      add(generic ? 2 : 6, `“${term}” in the description`);
      termMatched = true;
      if (!generic) specificMatched = true;
      why.push(`Its description mentions "${term}"`);
    }
  }

  // --- Category the applicant named (tags are sometimes wrong, so this is a nudge) ------------
  const categories = candidate.fundingCategories;
  const namedFilters = filtersOf(profile);
  const wantedCategories = namedFilters.fundingCategories.map((c) => c.value as string);
  const categoryMatch = wantedCategories.length > 0 && categories.some((c) => wantedCategories.includes(c));
  if (categoryMatch) {
    add(8, 'In a funding category you named');
    why.push('In a funding category you named');
  }
  // The search covers every agency, and a word like "bridge" or "transport" also names research programs. Applicants here
  // have a transportation project, so a listing tagged as a transportation or infrastructure program is a better fit than
  // a research listing that merely shares a word. This only ranks; it never removes anything.
  const transportProject = profile.projectTypes.some((t) => t.value !== 'other');
  const transportTagged = categories.some((c) => c === 'transportation' || c === 'infrastructure_investment_and_jobs_act');
  if (transportTagged && !categoryMatch && transportProject) {
    add(10, 'Tagged as a transportation or infrastructure program');
    why.push('Tagged as a transportation or infrastructure program');
  }
  // A shared word is not enough: "bridge gaps in cancer research" is not a bridge program. For a transportation project
  // a listing needs a sign of transportation in its tag, or in its title or purpose, to count as a likely match.
  const transportContext = transportTagged || TRANSPORT_CONTEXT.test(`${title} ${candidate.purpose ?? ''}`);
  if (transportProject && !transportContext) add(-8, 'Nothing in its title or purpose points to transportation');

  // --- Applicant type (soft: large general-purpose programs list only "other") ---------------
  const types = candidate.applicantTypes;
  const namedTypes = namedFilters.applicantTypes.map((t) => t.value as string);
  const wanted = [...new Set([...(profile.applicantType ? APPLICANT_API_TYPES[profile.applicantType.value] : []), ...namedTypes])];
  if ((profile.applicantType || namedTypes.length > 0) && wanted.length > 0) {
    const label = profile.applicantType ? APPLICANT_LABELS[profile.applicantType.value] : 'your type of organization';
    if (types.some((t) => wanted.includes(t))) {
      add(6, 'Lists your applicant type');
      why.push(`Lists ${label} as eligible applicants`);
    } else if (types.includes('unrestricted')) {
      add(3, 'Open to any applicant type');
    } else if (types.length > 0 && types.every((t) => t === 'other')) {
      watch.push(`Applicant types are listed only as "other", so check the notice to see whether ${label} can apply`);
    } else if (types.length > 0) {
      add(-10, 'Listed applicant types do not include yours');
      watch.push(`The listing's applicant types do not include ${label}; check the notice`);
    }
  }

  // --- Status and timing ---------------------------------------------------------------------
  const closeAt = parseDay(candidate.closeDate);
  if (historical) {
    watch.push('Closed or archived: not open for applications. Useful only to see what a past round required');
    if (closeAt !== null) {
      const recent = now.getTime() - closeAt <= 450 * DAY_MS;
      add(recent ? 4 : -4, recent ? 'Closed or archived recently' : 'Closed or archived long ago');
    }
  } else if (candidate.status === 'posted') {
    add(6, 'Open for applications');
    why.push('Open for applications (posted)');
    if (closeAt !== null) {
      const days = Math.ceil((closeAt - now.getTime()) / DAY_MS);
      if (days < 0) {
        add(-10, 'The listed close date has passed');
        watch.push(`The listed close date (${candidate.closeDate}) has passed`);
      } else if (days <= 30) {
        watch.push(`Closes in ${days} day${days === 1 ? '' : 's'} (${candidate.closeDate})`);
      }
    }
  } else if (candidate.status === 'forecasted') {
    add(2, 'Forecasted, not yet open');
    watch.push('Forecasted: not yet open, and details may change');
  }

  // --- Award size against the stated federal request (never against total project cost) ------
  const ask = profile.federalAskUsd?.value;
  if (ask !== undefined) {
    if (candidate.awardCeiling !== null && candidate.awardCeiling > 0) {
      if (candidate.awardCeiling >= ask) {
        add(4, 'Maximum award covers your request');
        why.push(`Maximum award (${money(candidate.awardCeiling)}) covers your stated request (${money(ask)})`);
      } else {
        add(-6, 'Maximum award is below your request');
        watch.push(`Maximum award (${money(candidate.awardCeiling)}) is below your stated request (${money(ask)})`);
      }
    }
    if (candidate.awardFloor !== null && candidate.awardFloor > ask) {
      watch.push(`Minimum award (${money(candidate.awardFloor)}) is above your stated request (${money(ask)})`);
    }
  }

  if (candidate.isCostSharing === true) {
    if (namedFilters.costSharing && namedFilters.costSharing.value === false) {
      add(-6, 'Requires cost sharing, which you said you cannot provide');
      watch.push('The listing says cost sharing or matching funds are required, and you said you cannot provide a match');
    } else {
      watch.push('The listing says cost sharing or matching funds are required');
    }
  }

  const termsKnown = profile.terms.length > 0;
  // A mode conflict needs a specific (non-generic) term match to stay "likely".
  const match: Ranked['match'] = termsKnown && termMatched && (modeConflicts.length === 0 || specificMatched) && (!transportProject || transportContext) ? 'likely' : 'weaker';
  if (match === 'weaker' && relevant0(termMatched, categoryMatch, profile) && score > 0) why.push('No project word matched closely; shown as one of the closest remaining listings');

  const relevant = relevant0(termMatched, categoryMatch, profile) && (!transportProject || transportContext || hasNamedFilters(profile));
  return { candidate, score, match, historical, why, watch, family: familyKey(candidate.title), modeConflict: modeConflicts.length > 0, parts, relevant };
}

/** Scores, folds editions of one program into the best entry, and sorts best first. */
export function rankCandidates(candidates: SearchCandidate[], options: RankOptions): Array<Ranked & { otherEditions: number }> {
  const byId = new Map<string, SearchCandidate>();
  for (const c of candidates) if (!byId.has(c.opportunityId)) byId.set(c.opportunityId, c);

  const scored = [...byId.values()].map((c) => scoreCandidate(c, options));
  const families = new Map<string, Ranked[]>();
  for (const r of scored) {
    const key = r.family || r.candidate.opportunityId;
    families.set(key, [...(families.get(key) ?? []), r]);
  }

  const folded = [...families.values()].map((group) => {
    const best = [...group].sort(
      (a, b) => b.score - a.score || (parseDay(b.candidate.closeDate) ?? 0) - (parseDay(a.candidate.closeDate) ?? 0)
    )[0];
    return { ...best, otherEditions: group.length - 1 };
  });
  const closes = (r: Ranked): number => parseDay(r.candidate.closeDate) ?? Number.MAX_SAFE_INTEGER;
  return folded.sort((a, b) => b.score - a.score || closes(a) - closes(b) || (a.candidate.title ?? '').localeCompare(b.candidate.title ?? ''));
}

/** Count of candidates that matched a project term (used to decide whether to widen the search). */
export const likelyCount = (ranked: Ranked[]): number => ranked.filter((r) => r.match === 'likely').length;

export const SHORTLIST_MAX = 5;
export const SHORTLIST_MIN = 4;

/**
 * Up to five entries: every likely match first, then (only to reach four) the best-scoring remaining
 * listings, marked "weaker". Candidates with a mode conflict or no positive score are left out
 * entirely rather than padding the list.
 */
export function selectShortlist(ranked: Array<Ranked & { otherEditions: number }>): ShortlistItem[] {
  const likely = ranked.filter((r) => r.match === 'likely');
  const weaker = ranked.filter((r) => r.match === 'weaker' && !r.modeConflict && r.score > 0 && r.relevant);
  const picked = likely.slice(0, SHORTLIST_MAX);
  if (picked.length < SHORTLIST_MIN) picked.push(...weaker.slice(0, SHORTLIST_MIN - picked.length));
  return picked.map(toItem);
}

function toItem(r: Ranked & { otherEditions: number }): ShortlistItem {
  const c = r.candidate;
  return {
    opportunityId: c.opportunityId,
    opportunityNumber: c.opportunityNumber,
    title: c.title ?? '(untitled)',
    agency: c.agencyName ?? c.agencyCode,
    status: c.status,
    historical: r.historical,
    closeDate: c.closeDate,
    postDate: c.postDate,
    awardCeiling: c.awardCeiling,
    awardFloor: c.awardFloor,
    isCostSharing: c.isCostSharing,
    applicantTypes: c.applicantTypes,
    match: r.match,
    whyItMayFit: r.why,
    watchOuts: r.watch,
    otherEditions: r.otherEditions,
    additionalInfoUrl: c.additionalInfoUrl,
    simplerUrl: simplerOpportunityUrl(c.opportunityId),
  };
}

const SCORED_MAX = 200;

/**
 * Every listing that was scored (after earlier editions were folded into one), best first, with the signals behind its
 * score and a plain reason it was or was not put in the list. For a person to inspect; nothing here changes the ranking.
 */
export function describeScored(ranked: Array<Ranked & { otherEditions: number }>, shownIds: ReadonlySet<string>): ScoredListing[] {
  return ranked.slice(0, SCORED_MAX).map((r) => {
    const c = r.candidate;
    const shown = shownIds.has(c.opportunityId);
    let note: string;
    if (shown) note = r.match === 'likely' ? 'Shown' : 'Shown as a weaker match to reach four';
    else if (r.match === 'likely') note = 'A likely match, but outside the best five';
    else if (r.modeConflict) note = 'Left out: a different mode than your project';
    else if (!r.relevant || r.score <= 0) note = 'Left out: no project word matched and nothing else counted in its favor';
    else note = 'Left out: enough likely matches were found';
    return {
      opportunityId: c.opportunityId,
      opportunityNumber: c.opportunityNumber,
      title: c.title ?? '(untitled)',
      status: c.status,
      historical: r.historical,
      score: r.score,
      match: r.match,
      shown,
      note,
      otherEditions: r.otherEditions,
      parts: r.parts,
      simplerUrl: simplerOpportunityUrl(c.opportunityId),
    };
  });
}
