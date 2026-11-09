# Find grants: how the list of grants is built

This describes what the server does when someone uses **Find grants**: where the code is, what it does, and in what order. Line numbers are for the working tree after the "all agencies, filters from the applicant's own words" change (07 Nov 2026); function names are the stable way to find things if the files change.

The page only sends the conversation and draws the answer. The list itself is built on the server by code. The language model reads the applicant's description into facts and filters, and writes one short note about the search. It does not choose, rank or write the "why it may fit" lines.

## The short version

1. The applicant's words are read into a **project profile**: project facts, and the **Simpler.Grants.gov filters** the applicant named, each with a **verbatim quote**. The model proposes; code verifies every quote.
2. The code may ask up to two guided questions first.
3. The code builds a **set of search requests** from the profile. **The search starts from all agencies**: no agency is assumed, and a filter that was not named is "any".
4. **All of those requests are sent at the same time, in parallel**, not one after another. See [Where the searches are sent in parallel](#where-the-searches-are-sent-in-parallel).
5. The results are merged, scored by code, and ranked.
6. If too few listings matched the applicant's words, one **fallback search** is sent as a second round, without the filters whose data is unreliable, and everything is ranked again.
7. Up to five listings are picked as the shortlist, and the results screen shows the filters with the applicant's quotes.

## Where the searches are sent in parallel

**`src/nofo/discovery/search.ts`, function `runPlans`, the `Promise.all` call at line 63 (lines 56-71).**

```ts
export async function runPlans(source, plans, cache, hooks, needRaw): Promise<PlanOutcome[]> {
  return Promise.all(                                   // line 63
    plans.map(async (plan): Promise<PlanOutcome> => {   // starts one task per search request, all at once
      hooks.onStart?.(plan);
      const outcome = await runOne(source, plan, cache, needRaw);   // sends (or reads the cache for) one search
      hooks.onDone?.(outcome);
      return outcome;
    })
  );
}
```

How it behaves:

- `plans.map(...)` starts every search at once. `Promise.all` then waits until all of them have finished. Nothing waits for an earlier search before the next one starts.
- `runOne` (`search.ts:73`) is a single search. It checks the in-memory cache first (10 minutes, up to 100 entries, `SearchCache` at the top of the same file). On a miss it calls `source.searchOpportunities(plan.body)`.
- **One failing search does not discard the others.** `runOne` catches its own error and returns it as part of the outcome (`error` is set, `result` is `null`). `Promise.all` therefore never rejects because of a single search. The caller decides what to do (below).
- Each search reports when it starts and finishes through `hooks.onStart` and `hooks.onDone`. Those hooks produce the live progress lines and the developer console lines.

### Where `runPlans` is called

Both calls are in `discoverTurn`, `src/nofo/discovery/service.ts`:

| Round | Line | What is sent |
|---|---|---|
| 1. Main searches | `service.ts:280` | Every plan from `primaryPlans(...)` (built at line 269), in parallel. With no filter named this is a single keyword search; with filters named it is two or three |
| 2. Fallback search, only if needed | `service.ts:308` | The single plan from `relaxedPlan(...)` (built at line 298). One search, so there is nothing to run in parallel |

Right after round 1 (`service.ts:281-284`): if **every** search failed, the turn fails with `SEARCH_FAILED`. If only some failed, the failures are added to the warnings and the turn carries on with the searches that worked.

### How a single search is actually sent

`runOne` → `SimplerOpportunitySource.searchOpportunities` (`src/nofo/simpler/source.ts:46`) → `SimplerGrantsClient.postJson` (`src/nofo/simpler/client.ts:112`) → `request(...)`, a native `fetch` `POST` to `/v1/opportunities/search` with the `X-API-Key` header (`client.ts:130-133`). Redirects are not followed (`redirect: 'manual'`), the key is sent only to the API host, and it is never put in a URL, an error message or the page.

## The filters

There are 14 filters in the API, shown as 13 rows on the results screen (agency and sub-agency are one row, as on simpler.grants.gov). Their names and values are in `SearchFilters` (`src/nofo/simpler/search.ts`), checked against the API's OpenAPI document.

| Filter (screen name) | Set from | Notes |
|---|---|---|
| Agency (`top_level_agency`, `agency`) | An agency the applicant named | The name must resolve to a code in the API's agency list (`POST /v1/agencies/search`, loaded by `AgencyDirectory` in `src/nofo/discovery/agencies.ts`, matched by `resolveAgency`). A name that matches several agencies, or none, is discarded and reported |
| Opportunity status | Default, or the "Include closed and archived" checkbox | Posted and forecasted unless the box is ticked |
| Funding instrument | Applicant's words | grant, cooperative agreement, procurement contract, other |
| Eligibility (`applicant_type`) | Applicant's words | 17 values. "Other" and "unrestricted" are added automatically, because many listings list only those |
| Category (`funding_category`) | Applicant's words | 28 values. Never inferred from the kind of project |
| Cost sharing (`is_cost_sharing`) | Applicant's words | Only from a quote about matching funds |
| Posted date, Closing date range | Applicant's words | "Last N days" is `start_date_relative: -N`; "next N days" is `end_date_relative: N`; fixed dates are supported |
| Award minimum, Award maximum | Applicant's words | Only from an explicit limit on the award. The federal request the applicant plans to ask for is **never** turned into an award filter |
| Estimated total program funding, Expected number of awards | Applicant's words | |
| Assistance listing number | Applicant's words | A number like 20.205 |

**Every filter except status has a verbatim quote**, and code checks it. `verifyFilters` (`src/nofo/discovery/profile-filters.ts:118`) keeps a filter only if:

- its quote is really in what the **applicant** wrote (never the assistant's words),
- any number, number of days or date in it appears in its quote,
- an agency resolves to a real agency code,
- values come from the API's allowed lists, so nothing made up reaches a request.

Code checks the quote and the numbers, not that the model read the words correctly. That is why the results screen shows every filter with its quote, for the applicant to check. If no model is configured, only the project type is read and no filters are (the page says so).

## The searches that are built

`primaryPlans` (`src/nofo/discovery/filters.ts:132`) builds the main set; `buildFilters` (`filters.ts:87`) turns the profile into the API's `filters`.

| Plan id | Built when | Filters | Sort and size |
|---|---|---|---|
| `keywords` | The profile has search words | Status plus **every filter the applicant named**; any of the words | Best text match first, up to 100 |
| `filters_only` | The applicant named at least one filter | The same filters, no words | Soonest close date first, up to 100 |
| `historical_recent` | "Include closed and archived" is ticked **and** a filter was named | The named filters, status closed or archived | Newest posted first, up to 100 |
| `broad` | No words and no filter were given | Status only | Soonest close date first, up to 50 |
| `relaxed` | **Second round only**: fewer than 4 listings matched the applicant's words and a named filter can be left out (`service.ts:297`) | Query, agency, dates, status, assistance listing; **without** the unreliable filters | Best text match first, up to 100 |

Notes:

- The search words are joined into one query, phrases quoted, at most **100 characters** (`buildQuery`, `src/nofo/discovery/profile.ts:90`). The API rejects longer queries.
- The words come from the applicant's own wording plus a short list code adds per project type. "transportation" is in every list: with every agency searched, a word like "bridge" mostly finds research programs ("bridge gaps in cancer research").
- About 1,500 listings are open or forecasted across all agencies, so there is no "pull everything" search any more. The words and the named filters do the narrowing.
- The filters left out in the fallback are listed in `RELAXABLE` (`filters.ts:38`): eligibility, category, funding instrument, cost sharing, the award ranges, program funding and number of awards. They are the ones whose data is often blank or "other" on real listings. The results screen and the trace say which were left out.

## The full order of one turn

All in `discoverTurn` (`src/nofo/discovery/service.ts:186`):

| Step | Code | What happens |
|---|---|---|
| 1 | `extractProfile` (`profile.ts:248`; `service.ts:214`), or `keywordProfile` (`profile.ts:372`; `service.ts:227`) when no model is configured or it fails | Reads the applicant's words into a profile. The model proposes each fact and filter with a verbatim quote; `verifyWire` (`profile.ts:294`) and `verifyFilters` discard anything whose quote is not in the applicant's own words |
| 2 | `guidedQuestions` (`service.ts:117`, called at `:244`) | May return up to 2 fixed-template questions (first 2 messages only). If it does, nothing is searched yet. "Skip the questions and search" bypasses this |
| 3 | `primaryPlans` (`service.ts:269`) | Builds the search requests |
| 4 | `runPlans` (`service.ts:280`) | **Sends them in parallel** (`search.ts:63`) |
| 5 | `rankCandidates` (`service.ts:291`; `rank.ts:265`) | Merges the results, removes duplicates, scores every listing, folds earlier editions of the same program into one entry, sorts best first |
| 6 | `relaxedPlan` + `runPlans` (`service.ts:297-313`) | Only if fewer than 4 listings matched the applicant's words: sends the fallback search, then ranks again |
| 7 | `selectShortlist` (`service.ts:317`; `rank.ts:297`) | Picks the list (below) |
| 8 | `explainSearch` (`service.ts:332`; `explain.ts`) | The one model-written piece: a short plain-language note about the search. Code checks it, and a template replaces it if it fails the checks |
| 9 | `describeFilters` (`applied-filters.ts:73`) | Builds the filters list shown under "What I understood from your description": each filter, its value, where it came from (**your words** with the quote, **default**, **your choice**, or **not set**) and whether the fallback left it out |

## How listings are scored

`scoreCandidate` (`src/nofo/discovery/rank.ts:115`). No model is involved. Every score is the sum of listed signals, and the "why it may fit" and "watch out" lines are written by code from the listing's own fields.

| Signal | Points |
|---|---|
| A project word is in the title (whole word or a simple form: plural, "-ed", "-ing", "resilient" for "resilience") | +12 (+4 for the generic word "infrastructure") |
| A project word is in the description only | +6 (+2 for "infrastructure") |
| In a funding category the applicant named | +8 |
| Tagged as a transportation or infrastructure program (for a transportation project, and not already counted above) | +10 |
| Nothing in its title or purpose points to transportation (for a transportation project) | −8 |
| Lists the applicant's type (the single applicant fact, or a named eligibility filter) | +6 |
| Open to any applicant type | +3 |
| Listed applicant types do not include the applicant's | −10 |
| Open for applications (posted) | +6 |
| Forecasted, not yet open | +2 |
| The listed close date has passed | −10 |
| Closed or archived recently / long ago | +4 / −4 |
| Maximum award covers the stated federal request | +4 |
| Maximum award is below the stated federal request | −6 |
| Requires cost sharing, when the applicant said they cannot provide a match | −6 |
| Program is for a different mode (rail, aviation, port…) than the project | −12 |

Award size is compared only with the **federal request** the applicant stated, never with total project cost. Cost sharing, a minimum award above the request, a close date within 30 days, and applicant types listed only as "other" add a "watch out" line but no points.

A listing is **likely** when a project word matched, and, for a transportation project, it also shows a sign of transportation (its tag, or a transportation word in its title or purpose). If its mode conflicts with the project's, a specific word must also have matched. Otherwise it is **weaker**. The transportation sign keeps a research listing that only shares a word ("bridge gaps in cancer research") from being called a likely match.

## How the list is picked

`selectShortlist` (`rank.ts:297`):

- Up to **5** likely matches, best score first. Ties go to the sooner close date.
- Only if there are fewer than **4**, it is topped up to 4 with the best-scoring "weaker" listings: not a mode conflict, a positive score, and a real reason to show them (a project word matched, the applicant named filters, or there was nothing at all to match on).
- Everything else is left out rather than padding the list.

## Seeing this for a real search

Turn on **developer mode** (the "Dev" tab on the right edge of the Find grants page). Each section shows part of the above for the search just run: the developer console, the API calls that were sent (with a curl command for each), how the calls were built, how the list was built, and every scored listing. The filters card, with the applicant's quotes, is always visible. See `public/js/dev-mode.js` and `public/js/discover.js`.

## Tests

`src/nofo/discovery/*.test.ts` (`filters`, `profile`, `profile-filters`, `agencies`, `applied-filters`, `rank`, `service`, `trace`, `explain`) cover the plans, the filter checks, the agency matching, the scoring and the whole turn with a fake search source and a mock model.
