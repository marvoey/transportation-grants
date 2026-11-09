import type { TermTrace } from './profile.js';
import { filtersOf, type SearchPlan } from './filters.js';
import { PROJECT_TYPE_LABELS, type BuildTrace, type ParameterSource, type ProjectProfile, type TraceStep } from './schemas.js';
import { money } from './rank.js';

/**
 * A plain account of how THIS search's API parameters were built from what the applicant said: who did each part (the
 * applicant, the language model, or code), and where every parameter value came from. It is written here, in code, from
 * the verified profile and the plans that ran, so it describes what actually happened and cannot drift from it. The
 * language model writes none of it. The only words of the applicant's that appear are the verbatim quotes that already
 * back each fact on the results screen.
 */

export interface TraceInput {
  /** How the profile was read. */
  reader: 'model' | 'keyword_fallback' | 'keyword';
  messageCount: number;
  profile: ProjectProfile;
  /** What the model proposed and code threw out, in code's own words (never the applicant's). */
  rejected: string[];
  terms: TermTrace;
  /** Every search that ran. */
  plans: SearchPlan[];
  includeHistorical: boolean;
  /** Set when the fallback search (without the unreliable filters) ran: how many likely matches there were before it. */
  relaxedAfterLikely: number | null;
  /** The plain names of the filters that fallback search left out. */
  relaxedFilters: string[];
  minimumLikely: number;
}

const list = (words: string[]): string => words.map((w) => `“${w}”`).join(', ');
const json = (value: unknown): string => JSON.stringify(value);

function factItems(profile: ProjectProfile): string[] {
  const items: string[] = [];
  for (const t of profile.projectTypes) items.push(`Project type: ${PROJECT_TYPE_LABELS[t.value]} — your words: “${t.quote}”`);
  if (profile.applicantType) items.push(`Applicant type: ${profile.applicantType.value.replace(/_/g, ' ')} — your words: “${profile.applicantType.quote}”`);
  if (profile.phase) items.push(`Stage: ${profile.phase.value.replace(/_/g, ' ')} — your words: “${profile.phase.quote}”`);
  if (profile.federalAskUsd) items.push(`Federal request: ${money(profile.federalAskUsd.value)} — your words: “${profile.federalAskUsd.quote}”`);
  if (profile.totalCostUsd) items.push(`Total project cost: ${money(profile.totalCostUsd.value)} — your words: “${profile.totalCostUsd.quote}”`);
  if (profile.stateName) items.push(`State: ${profile.stateName.value} — your words: “${profile.stateName.quote}”`);
  return items;
}

/** The filters the applicant named, each with their own words. */
function filterItems(profile: ProjectProfile): string[] {
  const f = filtersOf(profile);
  const items: string[] = [];
  const q = (quote: string): string => ` — your words: “${quote}”`;
  for (const a of f.agencies) items.push(`Agency: ${a.value.name} (${a.value.code})${q(a.quote)}`);
  for (const i of f.fundingInstruments) items.push(`Funding instrument: ${i.value.replace(/_/g, ' ')}${q(i.quote)}`);
  for (const t of f.applicantTypes) items.push(`Eligibility: ${t.value.replace(/_/g, ' ')}${q(t.quote)}`);
  for (const c of f.fundingCategories) items.push(`Category: ${c.value.replace(/_/g, ' ')}${q(c.quote)}`);
  if (f.costSharing) items.push(`Cost sharing: ${f.costSharing.value ? 'required' : 'not required'}${q(f.costSharing.quote)}`);
  if (f.postDate) items.push(`Posted date: ${JSON.stringify(f.postDate.value)}${q(f.postDate.quote)}`);
  if (f.closeDate) items.push(`Closing date: ${JSON.stringify(f.closeDate.value)}${q(f.closeDate.quote)}`);
  if (f.awardFloor) items.push(`Award minimum: ${JSON.stringify(f.awardFloor.value)}${q(f.awardFloor.quote)}`);
  if (f.awardCeiling) items.push(`Award maximum: ${JSON.stringify(f.awardCeiling.value)}${q(f.awardCeiling.quote)}`);
  if (f.totalProgramFunding) items.push(`Estimated program funding: ${JSON.stringify(f.totalProgramFunding.value)}${q(f.totalProgramFunding.quote)}`);
  if (f.expectedAwards) items.push(`Expected number of awards: ${JSON.stringify(f.expectedAwards.value)}${q(f.expectedAwards.quote)}`);
  for (const a of f.assistanceListings) items.push(`Assistance listing number: ${a.value}${q(a.quote)}`);
  return items;
}

export function buildTrace(input: TraceInput): BuildTrace {
  const { profile, terms, plans } = input;
  const keyword = plans.find((p) => p.body.query);
  const steps: TraceStep[] = [];

  steps.push({
    actor: 'you',
    title: 'You described the project',
    detail: `You sent ${input.messageCount} message${input.messageCount === 1 ? '' : 's'} (your description and any answers to the questions). Everything below starts from those words and from the two checkboxes you can tick.`,
  });

  if (input.reader === 'model') {
    steps.push({
      actor: 'model',
      title: 'The language model read your words and proposed a profile',
      detail:
        'It proposed the project type or types, the applicant type, the stage, the amounts and up to four search words, and had to copy a quote from your own words for each one. It does not choose the filters, the address, the parameter names or any value in the request.',
    });
  } else {
    steps.push({
      actor: 'code',
      title: 'Code read your words with a keyword reader',
      detail:
        input.reader === 'keyword_fallback'
          ? 'The language model could not read the description, so code matched project words in your text (bridge, trail, bus and so on) instead. It finds the project type and nothing else, so the amounts, applicant and stage were not read.'
          : 'No language model is configured on this server, so code matched project words in your text (bridge, trail, bus and so on). It finds the project type and nothing else, so the amounts, applicant and stage were not read.',
    });
  }

  const checked = [...factItems(profile), ...filterItems(profile)];
  steps.push({
    actor: 'code',
    title: input.reader === 'model' ? 'Code checked every proposal against your own words' : 'Code recorded what it found',
    detail:
      input.reader === 'model'
        ? 'A fact is kept only if its quote really appears in what you wrote; a dollar amount is kept only if it appears in its quote, and your request and the total cost are never swapped. Anything that fails is discarded, never shown as a fact.'
        : 'Each project type is kept with the words that matched.',
    items: [...checked, ...(checked.length === 0 ? ['Nothing in your words could be verified as a project fact.'] : []), ...input.rejected.map((r) => `Discarded: ${r}`)],
  });

  const termItems: string[] = [];
  if (terms.proposed.length) termItems.push(`The model proposed: ${list(terms.proposed)}`);
  if (terms.kept.length) termItems.push(`Kept, because they are in your words: ${list(terms.kept)}`);
  if (terms.dropped.length) termItems.push(`Dropped, because they are not in your words: ${list(terms.dropped)}`);
  if (terms.addedByCode.length) termItems.push(`Added by code from its word list for the project type${profile.projectTypes.length ? ` (${profile.projectTypes.map((t) => PROJECT_TYPE_LABELS[t.value].toLowerCase()).join(', ')})` : ''}: ${list(terms.addedByCode)}`);
  if (termItems.length === 0) termItems.push('There were no project words to search for.');
  steps.push({
    actor: 'code',
    title: 'Code decided the search words',
    detail:
      'A search word is only used if it appears in your words or comes from code\'s own list for the project type (for example “infrastructure” for a bridge, because large general programs describe themselves that way and rarely name the bridge). Words are lower-cased, stripped of punctuation and search operators, and limited to six, so nothing you type can change how the search behaves.',
    items: termItems,
  });

  if (keyword?.body.query) {
    const left = profile.terms.filter((t) => !keyword.body.query!.includes(t));
    steps.push({
      actor: 'code',
      title: 'Code built the query string',
      detail:
        'Phrases of several words are put in quotes, the words are joined with spaces, and the operator is OR, so a listing matches if it contains any of them. The API refuses a query longer than 100 characters, so code stops adding words before that.',
      items: [`query = ${json(keyword.body.query)}`, 'query_operator = "OR"', ...(left.length ? [`Left out to stay under 100 characters: ${list(left)}`] : [])],
    });
  } else {
    steps.push({
      actor: 'code',
      title: 'Code found no query to build',
      detail: 'With no project words there is nothing to put in a keyword query, so only the broad pull of every listing that passes the filters was sent.',
    });
  }

  const named = filterItems(profile);
  steps.push({
    actor: 'code',
    title: 'Code turned the filters you named into search filters',
    detail:
      'A filter is set only when you asked for it in your own words, with a quote code found in what you wrote; the kind of project never sets one. A filter you did not name is "any", so the search starts from every agency. The one default is status: open (posted or forecasted), plus closed and archived when you tick the box. An applicant type filter also lets through listings that list only "other" or "unrestricted", because many real listings do.',
    items: [
      ...(named.length ? named : ['No filters were named, so every agency is searched and nothing is narrowed except by status and your project words.']),
      input.includeHistorical
        ? 'Status = open (posted, forecasted) for the open searches, and closed or archived for the historical one, because you ticked “include closed and archived”.'
        : 'Status = posted or forecasted: only listings that are open or about to open.',
    ],
  });

  const searchItems = plans.map((p) => `${p.id}: ${p.label}`);
  steps.push({
    actor: 'code',
    title: 'Code chose which searches to run',
    detail:
      input.relaxedAfterLikely !== null
        ? `Only ${input.relaxedAfterLikely} listing${input.relaxedAfterLikely === 1 ? '' : 's'} matched your words (fewer than ${input.minimumLikely}), so code ran one more search without these filters, whose data is often blank or "other" on real listings: ${input.relaxedFilters.join(', ')}. Agency, dates and status were kept.`
        : 'A keyword search runs with every filter you named. If you named any filter, a second search runs on the filters alone, whatever the project words. Enough listings matched your words, so no fallback search was needed.',
    items: searchItems,
  });

  steps.push({
    actor: 'code',
    title: 'Code sent the requests and scored the answers',
    detail:
      'The server adds the API key itself; the language model never sees the key or the responses. Each listing returned is scored by points for your words, the filters you named, timing and award size, and the best are shown. After that, the model is used twice more, and neither use changes a parameter: to write the plain-language explanation of the search, and, if you choose to assess a grant, to draft the project description.',
  });

  // Where every parameter came from.
  const parameters: ParameterSource[] = [];
  const origin = (name: string): { origin: ParameterSource['origin']; why: string } => {
    if (name === 'opportunity_status') {
      return input.includeHistorical
        ? { origin: 'choice', why: 'Includes closed and archived because you ticked the box.' }
        : { origin: 'rule', why: 'Fixed rule: open listings only.' };
    }
    return { origin: 'words', why: 'You named this filter in your own words; code checked the quote against what you wrote.' };
  };
  for (const plan of plans) {
    const call = plan.id;
    for (const [name, value] of Object.entries(plan.body.filters ?? {})) {
      const o = origin(name);
      const historicalOnly = name === 'opportunity_status' && plan.id === 'historical_recent';
      parameters.push({
        call,
        parameter: `filters.${name}`,
        value: json(value),
        origin: historicalOnly ? 'choice' : o.origin,
        why: name === 'applicant_type' ? `${o.why} "other" and "unrestricted" were added because many listings list only those.` : historicalOnly ? 'Closed and archived, because you ticked the box.' : o.why,
      });
    }
    if (plan.body.query !== undefined) {
      parameters.push({ call, parameter: 'query', value: json(plan.body.query), origin: 'words', why: 'Your words: proposed by the model, kept only if found in what you wrote (plus code\'s own words for the project type), then joined by code.' });
      parameters.push({ call, parameter: 'query_operator', value: json(plan.body.query_operator ?? 'OR'), origin: 'rule', why: 'Fixed rule: a listing counts if it matches any word.' });
    }
    parameters.push({ call, parameter: 'pagination.page_size', value: String(plan.body.pagination.page_size), origin: 'rule', why: 'Fixed rule: how many listings to ask for, set per kind of search.' });
    parameters.push({ call, parameter: 'pagination.sort_order', value: json(plan.body.pagination.sort_order), origin: 'rule', why: 'Fixed rule: soonest deadline first for the filter-only search, best text match first for keyword searches.' });
  }
  return { steps, parameters };
}
