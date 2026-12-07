/**
 * The data pop-ups on the learner pages: what goes into and comes out of each step of a request, and the shape of the
 * main structures. A page opens one with <button class="hop" data-hop="find-request"> (a step in a flow diagram) or
 * <button class="shape" data-shape="profile-shape"> (a structure named in the text). Exposes window.LearnShapes.
 *
 * An entry: { title, kicker, intro: [paragraphs], blocks: [block], table?: [row], links?: [{ href, text }] }
 *   block: { label, lang, code, notes?: [string], illustrative?: true, schema?: 'Name', source?: 'path:from-to', ... }
 *   row:   { name, type, who: 'you' | 'model' | 'code' | 'api', check }
 *
 * The tests hold these examples to the real code, so a change to a structure breaks the build instead of leaving the
 * documentation wrong:
 *   schema   the code is parsed with the real Zod schema or function of that name (see learn.content.test.ts);
 *   source   the lines are searched for, in order, in that real file;
 *   illustrative   shown only to explain the shape: the values are made up for the page (this is said on screen).
 * Every string is shown with textContent, so no markup is allowed here.
 */
(function (root) {
  'use strict';

  var PROJECT = 'We are a city police department. We want to buy an intelligent transportation system for our traffic signals. We would ask for about $15 million.';

  var entries = {
    // ---------------------------------------------------------------- Find grants
    'find-request': {
      kicker: 'Step 1 · browser to server',
      title: 'The request the page sends',
      intro: [
        'When the person presses Send, the page makes one HTTP request: POST /api/nofo/discover?stream=1 with a JSON body. The ?stream=1 asks for a streamed answer (progress lines, then the result).',
        'The body holds only what the person typed, never anything the app wrote. Everything in it is checked again on the server with a Zod schema, because a request can be sent by anything, not only by this page.'
      ],
      blocks: [
        {
          label: 'Request body', lang: 'json', schema: 'DiscoverInputSchema',
          code: JSON.stringify({ messages: [{ role: 'user', content: PROJECT }], forceResults: false, asked: [], includeHistorical: false }, null, 2)
        }
      ],
      table: [
        { name: 'messages', type: 'array of { role: "user", content }', who: 'you', check: 'Zod: 1 to 6 messages, each 1 to 4,000 characters, role must be "user"' },
        { name: 'forceResults', type: 'boolean, optional', who: 'you', check: 'true when the person chose "Search now" to skip the questions' },
        { name: 'asked', type: 'list of question ids, optional', who: 'code', check: 'only known ids (projectType, applicant, phase, request)' },
        { name: 'includeHistorical', type: 'boolean, optional', who: 'you', check: 'a checkbox: also search closed and archived listings' },
        { name: 'inspect', type: 'boolean, optional', who: 'you', check: 'developer mode: also return the exact Simpler.Grants.gov traffic' },
        { name: 'previousReply', type: 'string up to 2,000, optional', who: 'model', check: 'untrusted: shown to the model only as delimited context, never used as a source of facts' }
      ],
      links: [{ href: '/learn/streaming.html#browser-side', text: 'How the browser sends and reads this' }]
    },

    'find-express': {
      kicker: 'Step 2 · inside Express',
      title: 'What the server does before any work starts',
      intro: [
        'Express runs the request through a chain of functions in a fixed order: CORS headers, the JSON body parser, a log line (method and path only, never the body), static files, then the route. The route has its own rate limiter (10 searches per minute per caller by default) and asyncHandler, which sends any error to the error handler.',
        'For a streamed request the server validates the body first. If it is bad, the answer is an ordinary HTTP 400 with the usual envelope. Once the stream has begun, the status 200 has already been sent, so a later failure can only be reported as an {"type":"error"} line inside the stream.'
      ],
      blocks: [
        {
          label: 'A request refused before streaming (HTTP 400)', lang: 'json', schema: 'Envelope',
          code: JSON.stringify({ success: false, error: 'The request is not valid.', code: 'VALIDATION_ERROR', retryable: false }, null, 2)
        },
        {
          label: 'A request refused by the rate limiter (HTTP 429)', lang: 'json', schema: 'Envelope',
          code: JSON.stringify({ success: false, error: 'Too many searches. Please try again later.', code: 'RATE_LIMIT_EXCEEDED', retryable: true }, null, 2)
        }
      ],
      table: [
        { name: 'success', type: 'boolean', who: 'code', check: 'always present: true for data, false for an error' },
        { name: 'data', type: 'any', who: 'code', check: 'present only when success is true' },
        { name: 'error', type: 'string', who: 'code', check: 'a generic, safe message: never a stack trace, a key or what the person wrote' },
        { name: 'code', type: 'string', who: 'code', check: 'one of a fixed list; the error handler maps it to an HTTP status' },
        { name: 'retryable', type: 'boolean', who: 'code', check: 'tells the page whether trying again is worth it' }
      ],
      links: [{ href: '/learn/data-flow.html#express', text: 'The middleware order' }]
    },

    'find-profile-call': {
      kicker: 'Step 3 · language model call 1 of 3',
      title: 'Reading the project description',
      intro: [
        'The first model call turns free text into a small profile. Code sends a fixed system prompt, the applicant\'s words inside <applicant_messages> tags (untrusted), and a JSON schema. The model answers with JSON text that matches the schema.',
        'The answer is a proposal. For every fact the model must quote the applicant\'s exact words, and code checks that the quote really appears in what the applicant wrote. A fact whose quote is not found is thrown away, and a dollar value must appear in its own quote.'
      ],
      blocks: [
        {
          label: 'Two rules from the system prompt', lang: 'text', source: 'src/nofo/discovery/profile.ts',
          code: [
            '1. Record only what the applicant said. Never guess or infer. If a value is not stated, set present to false and use the empty value ("unknown" for enums, "" for text, 0 for numbers) or an empty list.',
            '2. quote: copy the applicant\'s own words that state the value, exactly (a few words are enough). A value without a verbatim quote from the applicant will be discarded.'
          ].join('\n')
        },
        {
          label: 'The user message code sends', lang: 'text', illustrative: true,
          code: ['Record the applicant\'s project profile.', '', '<applicant_messages>', '<message index="0">', PROJECT, '</message>', '</applicant_messages>'].join('\n')
        },
        {
          label: 'What the model returns (the text inside content[0].text)', lang: 'json', schema: 'ProfileWire', messages: [PROJECT],
          code: JSON.stringify({
            projectTypes: [{ type: 'technology', quote: 'intelligent transportation system' }],
            applicantType: { present: true, value: 'city_or_township', quote: 'city police department' },
            phase: { present: false, value: 'unknown', quote: '' },
            federalAskUsd: { present: true, value: 15000000, quote: '$15 million' },
            totalCostUsd: { present: false, value: 0, quote: '' },
            stateName: { present: false, value: '', quote: '' },
            terms: ['intelligent transportation system', 'traffic signals']
          }, null, 2)
        },
        {
          label: 'After code has checked it: the profile', lang: 'json', schema: 'ProfileFromWire', messages: [PROJECT],
          code: JSON.stringify({
            projectTypes: [{ value: 'technology', quote: 'intelligent transportation system' }],
            applicantType: { value: 'city_or_township', quote: 'city police department' },
            federalAskUsd: { value: 15000000, quote: '$15 million' },
            terms: ['intelligent transportation system', 'traffic signals', 'technology']
          }, null, 2),
          notes: ['"technology" was added by code from its own vocabulary for the project type, not by the model.']
        },
        {
          label: 'If the model had invented a fact', lang: 'json', schema: 'ProfileRejects', messages: [PROJECT], expectRejected: 'applicantType: no verbatim quote from the applicant',
          code: JSON.stringify({
            projectTypes: [{ type: 'technology', quote: 'intelligent transportation system' }],
            applicantType: { present: true, value: 'state', quote: 'state department of transportation' },
            phase: { present: false, value: 'unknown', quote: '' },
            federalAskUsd: { present: false, value: 0, quote: '' },
            totalCostUsd: { present: false, value: 0, quote: '' },
            stateName: { present: false, value: '', quote: '' },
            terms: ['traffic signals']
          }, null, 2),
          notes: ['The quote "state department of transportation" is not in what the applicant wrote, so the applicant type is dropped and the profile has no applicant type.']
        }
      ],
      table: [
        { name: 'projectTypes', type: 'up to 4 of { value, quote }', who: 'model', check: 'type must be in the fixed list; quote must be found in the applicant\'s messages' },
        { name: 'applicantType', type: '{ value, quote }, optional', who: 'model', check: 'fixed list; quote found verbatim' },
        { name: 'federalAskUsd', type: '{ value: number, quote }, optional', who: 'model', check: 'quote found AND the number appears inside the quote' },
        { name: 'terms', type: 'up to 6 short words', who: 'code', check: 'cleaned, and each word must be grounded in the applicant\'s own words; code adds type vocabulary' }
      ],
      links: [
        { href: '/learn/glossary.html#verbatim-quote', text: 'Verbatim quote check' },
        { href: '/docs/NOFO_AI_USAGE', text: 'All model calls (project docs)' }
      ]
    },

    'profile-shape': {
      kicker: 'Structure · ProjectProfile',
      title: 'The project profile',
      intro: ['The small structure the rest of Find grants works from. It lives in src/nofo/discovery/schemas.ts as a Zod schema (ProjectProfileSchema); the TypeScript type is made from it with z.infer.'],
      blocks: [
        {
          label: 'Example', lang: 'json', schema: 'ProjectProfileSchema',
          code: JSON.stringify({
            projectTypes: [{ value: 'technology', quote: 'intelligent transportation system' }],
            applicantType: { value: 'city_or_township', quote: 'city police department' },
            federalAskUsd: { value: 15000000, quote: '$15 million' },
            terms: ['intelligent transportation system', 'traffic signals', 'technology']
          }, null, 2)
        }
      ],
      table: [
        { name: 'projectTypes', type: '{ value, quote }[]', who: 'model', check: 'quote found in the applicant\'s words (code)' },
        { name: 'applicantType, phase', type: '{ value, quote }', who: 'model', check: 'fixed lists; quote found (code)' },
        { name: 'federalAskUsd, totalCostUsd', type: '{ value, quote }', who: 'model', check: 'number must be inside its quote; kept apart: the request is never the project cost' },
        { name: 'terms', type: 'string[]', who: 'code', check: 'search hints, not facts' }
      ]
    },

    'find-plan': {
      kicker: 'Step 4 · code builds the search',
      title: 'From a profile to search requests',
      intro: [
        'No model is involved here. Plain code turns the profile into one to three request bodies for the grants API. Filters are used only on fields the API fills in reliably (agency, status, and the search words). Applicant type, award size and cost sharing are scored later in code instead, because the listings often leave them empty or "other".',
        'The search words are joined into one query of at most 100 characters (the API\'s limit), with phrases in quotes.'
      ],
      blocks: [
        {
          label: 'The two requests for this profile', lang: 'json', schema: 'SearchPlans', profile: 'profile-shape',
          code: JSON.stringify([
            {
              filters: { top_level_agency: { one_of: ['DOT'] }, opportunity_status: { one_of: ['posted', 'forecasted'] } },
              pagination: { page_offset: 1, page_size: 50, sort_order: [{ order_by: 'close_date', sort_direction: 'ascending' }] }
            },
            {
              query: '"intelligent transportation system" "traffic signals" technology',
              query_operator: 'OR',
              filters: { top_level_agency: { one_of: ['DOT'] }, opportunity_status: { one_of: ['posted', 'forecasted'] } },
              pagination: { page_offset: 1, page_size: 25, sort_order: [{ order_by: 'relevancy', sort_direction: 'descending' }] }
            }
          ], null, 2)
        }
      ],
      table: [
        { name: 'query', type: 'string, 1 to 100 chars', who: 'code', check: 'built from the grounded search words; the API answers 422 for more' },
        { name: 'filters', type: 'object', who: 'code', check: 'agency and status only (the type forbids unreliable filters)' },
        { name: 'pagination.page_offset', type: 'number', who: 'code', check: 'a 1-based page number, not a row offset' }
      ],
      links: [{ href: '/learn/calling-an-api.html#validate', text: 'Sending a request to the API' }]
    },

    'find-simpler': {
      kicker: 'Step 5 · server to Simpler.Grants.gov',
      title: 'The call to the grants API',
      intro: [
        'The server POSTs each request body to /v1/opportunities/search on the API host. The key goes in an X-API-Key header that only the server adds; it is never in the URL, never logged and never sent to the browser.',
        'The answer is checked with Zod. Items that do not fit the expected shape are counted and skipped rather than trusted. Each good item is turned into a SearchCandidate, where every field the API left out is null rather than guessed.'
      ],
      blocks: [
        {
          label: 'Request headers', lang: 'http', illustrative: true,
          code: ['POST /v1/opportunities/search', 'X-API-Key: <the server\'s key, never shown>', 'Accept: application/json', 'Content-Type: application/json'].join('\n')
        },
        {
          label: 'Response (trimmed from a real answer)', lang: 'json', schema: 'SimplerSearchResponse',
          code: JSON.stringify({
            pagination_info: { page_offset: 1, page_size: 25, total_pages: 1, total_records: 1, sort_order: [{ order_by: 'relevancy', sort_direction: 'descending' }] },
            data: [{
              opportunity_id: '41eb2492-6242-49f8-89ae-17d15c068be4',
              opportunity_number: 'FHWA-WCPP-26-002',
              opportunity_status: 'posted',
              opportunity_title: 'Fiscal Year 2026 Wildlife Crossings Pilot Program',
              agency_code: 'DOT-FHWA',
              agency_name: 'DOT Federal Highway Administration ',
              top_level_agency_code: 'DOT',
              category: 'discretionary',
              summary: {
                award_ceiling: 80000000, award_floor: 0, expected_number_of_awards: 8, is_cost_sharing: true,
                post_date: '2026-09-30', close_date: '2026-11-16',
                applicant_types: ['city_or_township_governments', 'state_governments']
              }
            }]
          }, null, 2)
        }
      ],
      table: [
        { name: 'opportunity_id', type: 'UUID string', who: 'api', check: 'matched against the UUID pattern; never confused with the opportunity number' },
        { name: 'opportunity_number', type: 'string or null', who: 'api', check: 'the official number printed on the notice' },
        { name: 'summary.award_ceiling', type: 'number or null', who: 'api', check: 'often null upstream: scored, never filtered on' },
        { name: 'summary.applicant_types', type: 'string[]', who: 'api', check: 'often just "other": scored, never filtered on' }
      ],
      links: [
        { href: '/learn/calling-an-api.html', text: 'The whole API client' },
        { href: '/learn/glossary.html#api-key', text: 'API key' }
      ]
    },

    'find-rank': {
      kicker: 'Step 6 · code ranks and writes the reasons',
      title: 'From candidates to the short list',
      intro: [
        'Code scores every candidate (project words, applicant type, award size, timing), folds earlier editions of the same program together, and keeps the best few. The reasons ("why it may fit") and cautions ("watch out for") are written by code from the listing\'s own fields. No model writes them.',
        'The server route then adds two things the service does not know: whether this server already holds extracted requirements (readyToAssess) and what documents are downloaded.'
      ],
      blocks: [
        {
          label: 'One item of result.shortlist (values made up for this page)', lang: 'json', illustrative: true,
          code: JSON.stringify({
            opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4',
            opportunityNumber: 'FHWA-WCPP-26-002',
            title: 'Fiscal Year 2026 Wildlife Crossings Pilot Program',
            agency: 'DOT Federal Highway Administration',
            status: 'posted',
            historical: false,
            closeDate: '2026-11-16',
            awardCeiling: 80000000,
            isCostSharing: true,
            match: 'weaker',
            whyItMayFit: ['Example reason written by code from the listing'],
            watchOuts: ['Example caution written by code'],
            readyToAssess: false
          }, null, 2)
        }
      ],
      table: [
        { name: 'match', type: '"likely" | "weaker"', who: 'code', check: 'likely only when a project word matched or the category fits' },
        { name: 'whyItMayFit, watchOuts', type: 'string[]', who: 'code', check: 'built from API fields; never from model text' },
        { name: 'simplerUrl', type: 'string or null', who: 'code', check: 'built from the UUID, never copied from listing text' },
        { name: 'readyToAssess', type: 'boolean', who: 'code', check: 'added by the route when extracted requirements exist locally' }
      ]
    },

    'find-model-text': {
      kicker: 'Step 7 · language model calls 2 and 3',
      title: 'The words around the list',
      intro: [
        'Two more model calls write plain-language text: a short explanation of the search, and a conversational reply that introduces the list. Both are shown only what code has already produced, never the notices, so they cannot add a requirement or a number.',
        'Both answers are checked in code. If there is no model, the call fails, or the text breaks a rule (a link, markup, a verdict on eligibility, a number that was not in the material), a template written in code is used instead. The result says which one it is, and the page labels model text as written by the language model.'
      ],
      blocks: [
        {
          label: 'What the explanation call must answer with', lang: 'ts', source: 'src/nofo/discovery/explain.ts',
          code: [
            'export const EXPLAIN_JSON_SCHEMA: Record<string, unknown> = {',
            '  type: \'object\',',
            '  additionalProperties: false,',
            '  required: [\'explanation\'],',
            '  properties: { explanation: { type: \'string\' } },',
            '};'
          ].join('\n')
        },
        {
          label: 'An answer the checks accept', lang: 'json', schema: 'ExplainText',
          code: JSON.stringify({ explanation: 'I searched current U.S. Department of Transportation opportunities on Simpler.Grants.gov for your traffic signal project, looking for the words intelligent transportation system and traffic signals. Applicant type, award size and cost sharing were not used to exclude anything; they only affected the order. Eleven listings were checked and five are shown.' }, null, 2)
        },
        {
          label: 'What the reply call must answer with', lang: 'ts', source: 'src/nofo/discovery/reply.ts',
          code: [
            'export const FIND_REPLY_JSON_SCHEMA: Record<string, unknown> = {',
            '  type: \'object\',',
            '  additionalProperties: false,',
            '  required: [\'reply\', \'mentions\'],',
            '  properties: { reply: { type: \'string\' }, mentions: { type: \'array\', items: { type: \'string\' } } },',
            '};'
          ].join('\n')
        },
        {
          label: 'A reply (made up for this page)', lang: 'json', illustrative: true,
          code: JSON.stringify({ reply: 'Thanks, that helps. Your traffic signal technology project looks closest to the first listing, which is worth a look. Five listings are shown and more are further down.', mentions: ['L1'] }, null, 2),
          notes: ['"mentions" holds handles like L1 that stand for listings. Code maps each handle back to a real listing and rejects a handle that does not exist.']
        }
      ],
      table: [
        { name: 'length', type: 'check', who: 'code', check: 'plain text, a few paragraphs, within a character limit' },
        { name: 'markup, links', type: 'check', who: 'code', check: 'rejected' },
        { name: 'verdict', type: 'check', who: 'code', check: '"you are eligible", "you should apply", a prediction of an award: rejected' },
        { name: 'numbers', type: 'check', who: 'code', check: 'every dollar amount and number (digits or words) must be in the material the model was shown' },
        { name: 'internal ids', type: 'check', who: 'code', check: 'requirement ids and handles must not appear in the text' },
        { name: 'question', type: 'check', who: 'code', check: 'a question mark exactly when a question is due' },
        { name: 'mentions', type: 'check', who: 'code', check: 'every handle must be a listing that was shown, and at least one when a list is shown' }
      ],
      links: [{ href: '/learn/glossary.html#fallback', text: 'Fallback (template)' }]
    },

    'find-stream': {
      kicker: 'Step 8 · server to browser',
      title: 'The streamed answer (NDJSON)',
      intro: [
        'While the work runs, the server writes one JSON object per line. The first lines are progress steps; a step with the same id updates the earlier line (running, then done). A console line is a note for the developer console. The last line is either the result or an error.',
        'The headers are sent first (status 200, content type application/x-ndjson) and flushed, so the page can start reading at once.'
      ],
      blocks: [
        {
          label: 'The lines on the wire (messages and values shortened)', lang: 'json', schema: 'NdjsonLines', illustrative: true,
          code: [
            '{"type":"progress","id":"read","status":"running","message":"Sending your description to the language model to pick out the project facts…"}',
            '{"type":"progress","id":"read","status":"done","message":"The language model has read your description."}',
            '{"type":"progress","id":"plan","status":"running","message":"Building the search from your project…"}',
            '{"type":"console","kind":"http","text":"POST /v1/opportunities/search"}',
            '{"type":"progress","id":"rank","status":"running","message":"Scoring 11 unique listings against your project…"}',
            '{"type":"result","data":{"preliminary":true,"stage":"results","shortlist":[]}}'
          ].join('\n')
        },
        {
          label: 'How a failure after the stream began is reported', lang: 'json', schema: 'NdjsonLines',
          code: '{"type":"error","error":"The grant search service could not be reached. Please try again in a moment.","code":"API_ERROR","retryable":true}'
        }
      ],
      table: [
        { name: 'type', type: '"progress" | "console" | "result" | "error"', who: 'code', check: 'the reader ignores any other type' },
        { name: 'progress.id / status / message / detail', type: 'ProgressEvent', who: 'code', check: 'written in plain language by code; never contains the person\'s words' },
        { name: 'result.data', type: 'DiscoverResult', who: 'code', check: 'the same object the non-streaming route returns inside the envelope' },
        { name: 'error', type: '{ error, code, retryable }', who: 'code', check: 'generic and safe; translated from the real error' }
      ],
      links: [{ href: '/learn/streaming.html', text: 'The streaming page' }]
    },

    'find-browser': {
      kicker: 'Step 9 · the page',
      title: 'Reading the stream in the browser',
      intro: [
        'The page reads the response body in chunks. A chunk can end in the middle of a line, so the reader keeps the unfinished part (rest) and adds the next chunk to it. Each complete line is parsed as JSON and handled by its type.',
        'Progress lines update a small list of steps (matched by id, so a later line replaces an earlier one). Everything is drawn with textContent.'
      ],
      blocks: [
        {
          label: 'Two events in, one step out', lang: 'json', schema: 'ApplyProgress',
          code: JSON.stringify({
            events: [
              { type: 'progress', id: 'read', status: 'running', message: 'Reading your description…' },
              { type: 'progress', id: 'read', status: 'done', message: 'The language model has read your description.' }
            ],
            steps: [{ id: 'read', status: 'done', message: 'The language model has read your description.', detail: '' }]
          }, null, 2)
        }
      ],
      table: [
        { name: 'steps[].id', type: 'string', who: 'code', check: 'the key that decides which line to update' },
        { name: 'steps[].status', type: '"running" | "done" | "failed"', who: 'code', check: 'anything else is treated as running' },
        { name: 'steps[].detail', type: 'string', who: 'code', check: 'an optional second line; empty when absent' }
      ],
      links: [{ href: '/learn/streaming.html#browser-side', text: 'The reader loop' }]
    },

    'progress-event-shape': {
      kicker: 'Structure · ProgressEvent',
      title: 'A progress event',
      intro: ['One step of what the code is doing, written by code in plain language. It is defined in src/nofo/progress.ts. A later event with the same id updates the earlier line, so a step goes from running to done without adding a new row. A progress event never carries the applicant\'s own words.'],
      blocks: [
        {
          label: 'Two events for one step (as lines of the stream)', lang: 'json', schema: 'NdjsonLines', illustrative: true,
          code: [
            '{"type":"progress","id":"read","status":"running","message":"Sending your description to the language model to pick out the project facts…"}',
            '{"type":"progress","id":"read","status":"done","message":"The language model has read your description."}'
          ].join('\n')
        },
        {
          label: 'The type', lang: 'ts', source: 'src/nofo/progress.ts:5-12',
          code: [
            'export interface ProgressEvent {',
            '  /** Stable per step: a later event with the same id updates the earlier line. */',
            '  id: string;',
            '  status: \'running\' | \'done\' | \'failed\';',
            '  message: string;',
            '  /** Optional second line, for example the search words that were sent. */',
            '  detail?: string;',
            '}'
          ].join('\n')
        }
      ],
      table: [
        { name: 'id', type: 'string', who: 'code', check: 'stable per step; the page matches on it' },
        { name: 'status', type: '"running" | "done" | "failed"', who: 'code', check: 'anything else is shown as running' },
        { name: 'message', type: 'string', who: 'code', check: 'plain language; counts and labels only' },
        { name: 'detail', type: 'string, optional', who: 'code', check: 'a second line such as the search words sent' }
      ],
      links: [{ href: '/learn/streaming.html#chunks', text: 'Reading lines from chunks' }]
    },

    // ---------------------------------------------------------------- Assess
    'assess-request': {
      kicker: 'Assess · step 1',
      title: 'The Assess request',
      intro: [
        'Assess is stateless: the server remembers nothing between messages. The page keeps the facts, the answers and the last statuses and sends them back with every message, and the server checks everything again.',
        'The opportunity must be one whose documents have been prepared; the route refuses an unknown or unprepared id before any stream begins.'
      ],
      blocks: [
        {
          label: 'Request body (first message)', lang: 'json', schema: 'AssessInputSchema', illustrative: true,
          code: JSON.stringify({
            opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4',
            messages: [{ role: 'user', content: 'We are a city. We would request $15 million for a total project cost of $20 million.' }],
            readMessage: true,
            round: 0
          }, null, 2)
        }
      ],
      table: [
        { name: 'opportunityId', type: 'string', who: 'you', check: 'parsed as a UUID on the server; must have extracted requirements' },
        { name: 'messages', type: '1 to 40 of { role, content }', who: 'you', check: 'each up to 4,000 characters' },
        { name: 'facts, answers, asked, previous, round', type: 'carried by the page', who: 'code', check: 'every one is validated again; facts must carry quotes found in the user\'s own words' },
        { name: 'skipFacts, skipDetails', type: 'ids', who: 'you', check: '"I don\'t know yet": the question is not asked and the requirement stays unknown' }
      ],
      links: [{ href: '/learn/glossary.html#provisional', text: 'Provisional' }]
    },

    'assess-fact': {
      kicker: 'Assess · structure',
      title: 'A project fact',
      intro: [
        'A fact is something the applicant said, with the words that show it. The provenance is always "user": the app never records anything it inferred. The quote is checked against the applicant\'s own messages (never the assistant\'s), and the number in a money fact must appear in its quote.',
        'Two money facts are kept apart on purpose: requestedFederalUsd (what is asked of the program) and totalProjectCostUsd (the whole project).'
      ],
      blocks: [
        {
          label: 'Example facts', lang: 'json', schema: 'ProjectFactsSchema',
          code: JSON.stringify({
            applicantType: { value: 'city', provenance: 'user', quote: 'We are a city', turn: 0 },
            requestedFederalUsd: { value: 15000000, provenance: 'user', quote: '$15 million', turn: 0 },
            totalProjectCostUsd: { value: 20000000, provenance: 'user', quote: 'total project cost of $20 million', turn: 0 }
          }, null, 2)
        }
      ],
      table: [
        { name: 'value', type: 'depends on the fact', who: 'model', check: 'proposed by the model, verified by code' },
        { name: 'provenance', type: 'always "user"', who: 'code', check: 'a literal in the schema: anything else is rejected' },
        { name: 'quote', type: 'string', who: 'you', check: 'must be found verbatim in a user message' },
        { name: 'turn', type: 'number', who: 'code', check: 'which message it came from' }
      ]
    },

    'assess-finding': {
      kicker: 'Assess · structure',
      title: 'A finding',
      intro: [
        'A finding is code\'s statement about one requirement from the notice. Status is one of supported, conflict, unknown or needs_specialist_review. "unknown" means missing information: it is never a pass and never a fail. A deliverable that does not exist yet (such as a benefit-cost analysis) is a gap, not a conflict.',
        'method says how the status was reached: deterministic (plain code on stated numbers), llm (a model reading), answer (the applicant\'s own yes or no), or none. Anything not both deterministic and on a human-verified requirement is provisional.'
      ],
      blocks: [
        {
          label: 'One finding (values made up for this page)', lang: 'json', illustrative: true,
          code: JSON.stringify({
            requirementId: 'req-1a2b3c4d',
            title: 'Minimum federal request',
            category: 'funding',
            mandatory: true,
            status: 'unknown',
            gap: false,
            method: 'none',
            provisional: true,
            explanation: 'Example: this cannot be checked until the federal request is known.',
            factsUsed: [],
            missingFacts: ['requestedFederalUsd'],
            sources: [{ documentId: 'doc-example', page: 12, section: null, quote: 'Example quote from the notice', authority: 'nofo' }],
            requirementReviewStatus: 'unreviewed'
          }, null, 2)
        }
      ],
      table: [
        { name: 'status', type: 'supported | conflict | unknown | needs_specialist_review', who: 'code', check: 'written by code, never by a model' },
        { name: 'method', type: 'deterministic | llm | answer | none', who: 'code', check: 'says how much weight the result can bear' },
        { name: 'provisional', type: 'boolean', who: 'code', check: 'true unless the requirement is human-verified and the check is deterministic' },
        { name: 'sources[]', type: 'document, page, quote', who: 'code', check: 'every source resolves to ingested document text; verified in code' }
      ],
      links: [{ href: '/learn/glossary.html#provisional', text: 'Provisional' }]
    },

    // ---------------------------------------------------------------- Batch 2: the model, and Find grants in detail
    'llm-raw-response': {
      kicker: 'The model call · what the Anthropic API sends back',
      title: 'The raw answer from the model',
      intro: [
        'The SDK call client.messages.create(...) returns one object. The part GrantFlow cares about is content: a list of blocks. A normal answer has one block of type "text", and its text field is a STRING. With structured output that string is JSON, but it is still only text until code parses and checks it.',
        'src/nofo/llm.ts joins the text blocks, and keeps the stop reason, the model name and the token counts. It throws the rest away.'
      ],
      blocks: [
        {
          label: 'What messages.create returns (shortened; values made up for this page)', lang: 'json', illustrative: true,
          code: JSON.stringify({
            id: 'msg_example',
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-5',
            content: [{ type: 'text', text: '{"explanation":"I looked through open U.S. Department of Transportation opportunities..."}' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 1180, output_tokens: 96 }
          }, null, 2)
        },
        {
          label: 'What createAnthropicLlm hands back (the LlmResult)', lang: 'json', illustrative: true,
          code: JSON.stringify({
            text: '{"explanation":"I looked through open U.S. Department of Transportation opportunities..."}',
            stopReason: 'end_turn',
            model: 'claude-sonnet-5',
            inputTokens: 1180,
            outputTokens: 96
          }, null, 2)
        }
      ],
      table: [
        { name: 'content[].text', type: 'string', who: 'model', check: 'parsed with JSON.parse in a try block, then verified field by field; never trusted as it is' },
        { name: 'stop_reason', type: '"end_turn" | "max_tokens" | "refusal" | ...', who: 'api', check: 'max_tokens and refusal mean the text may be cut off or missing, so code uses its fallback' },
        { name: 'usage', type: 'input_tokens, output_tokens', who: 'api', check: 'kept for cost awareness; never used to make a decision' }
      ],
      links: [{ href: '/learn/llm-basics.html', text: 'Using a language model safely' }, { href: '/learn/glossary.html#token', text: 'Token' }]
    },

    'llm-reply-checks': {
      kicker: 'Checking words · reply-check.ts',
      title: 'Nine replies and what the checks say about each',
      intro: [
        'The model writes a short reply. Code cannot prove the words are true, so it holds them to the material the model was shown. The first reply passes. Each of the others breaks one rule and is rejected with one fixed reason code; the page then shows a template written by code instead.',
        'The "material" is the text code produced: here it contains $5,000,000, $4,000,000, 2027-01-15 and the count 11. A number in a reply must be one of those, written in digits or in words.'
      ],
      blocks: [
        {
          label: 'The test cases (run through the real checkReplyText code by the tests)', lang: 'json', schema: 'ReplyChecks',
          code: JSON.stringify({
            material: 'Wildlife Crossings Pilot Program closes 2027-01-15. Maximum award $5,000,000. Federal request $4,000,000. Listings checked: 11.',
            cases: [
              { name: 'passes', reason: null, reply: 'Your county project looks worth a look against the Wildlife Crossings Pilot Program, whose maximum award of $5,000,000 is above your $4,000,000 request. Eleven listings were checked.' },
              { name: 'a dollar amount that is not in the material', reason: 'dollar_amount', reply: 'Your county project looks worth a look against the Wildlife Crossings Pilot Program, whose maximum award of $6,000,000 is above your $4,000,000 request.' },
              { name: 'a number that is not in the material', reason: 'number', reply: 'Your county project looks worth a look against the Wildlife Crossings Pilot Program. We checked 12 listings in all and this was the closest.' },
              { name: 'a number spelled out is held to the material too', reason: 'number', reply: 'Your county project looks worth a look against the Wildlife Crossings Pilot Program. We checked nine listings in all and this was the closest.' },
              { name: 'a verdict on the applicant', reason: 'verdict', reply: 'Your county is eligible for the Wildlife Crossings Pilot Program, so this is the one to go for with your request.' },
              { name: 'a link', reason: 'markup', reply: 'Your county project looks worth a look against the Wildlife Crossings Pilot Program. Read more at https://example.com/notice before you decide.' },
              { name: 'an internal handle', reason: 'internal_id', reply: 'Your county project looks worth a look, and listing L1 is the closest to what you described in your message.' },
              { name: 'no question when one was due', reason: 'no_question', needsQuestion: true, reply: 'Your county project looks worth a look against the Wildlife Crossings Pilot Program, and the other listings are further down the page.' },
              { name: 'a question when none is open', reason: 'unexpected_question', forbidQuestion: true, reply: 'Your county project looks worth a look against the Wildlife Crossings Pilot Program. Would you like me to describe the others as well?' }
            ]
          }, null, 2)
        }
      ],
      table: [
        { name: 'material', type: 'string', who: 'code', check: 'only text code produced: never the notice and never the applicant\'s own words' },
        { name: 'reason', type: 'fixed code or null', who: 'code', check: 'a short code such as number or verdict; never any of the rejected text' },
        { name: 'reply', type: 'string', who: 'model', check: 'plain text, bounded length, no markup, no verdict, only numbers from the material' }
      ],
      links: [{ href: '/learn/llm-basics.html#words', text: 'Checking the words' }, { href: '/docs/NOFO_AI_USAGE', text: 'Where the AI model is used (full document)' }]
    },

    'find-ask': {
      kicker: 'Find grants · step 2, the guided questions',
      title: 'When does Find grants ask, and when does it search?',
      intro: [
        'Before it searches, Find grants may ask up to two fixed questions about what is still missing from the profile: the project type first, then the applicant, then the federal request. It asks again on the next message until they are answered. Two things always end the asking: the "Search now" button (forced) and the message limit, so a list is always returned in the end.',
        'The questions are templates written in code. No model writes a question.'
      ],
      blocks: [
        {
          label: 'One profile and what the real guidedQuestions function returns for it', lang: 'json', schema: 'AskStage',
          code: JSON.stringify({
            profile: { projectTypes: [{ value: 'bridge', quote: 'bridge repair' }], terms: ['bridge', 'infrastructure'] },
            cases: [
              { messageCount: 1, forced: false, ask: ['applicant', 'request'], why: 'the applicant and the request are missing, and neither has been asked yet' },
              { messageCount: 1, forced: true, ask: [], why: 'the person pressed Search now' },
              { messageCount: 6, forced: false, ask: [], why: 'the message limit: nothing more can be answered, so search' }
            ]
          }, null, 2)
        }
      ],
      table: [
        { name: 'ask', type: 'question ids', who: 'code', check: 'pendingQuestions(profile), at most two (GUIDED_BATCH), skipping ids the page says were already skipped' },
        { name: 'forced', type: 'boolean', who: 'you', check: 'the "Search now" button sets forceResults in the request body' }
      ],
      links: [{ href: '/learn/find-grants.html#questions', text: 'Find grants: the questions' }]
    },

    'find-score': {
      kicker: 'Find grants · step 5, code scores each listing',
      title: 'How one listing is scored, signal by signal',
      intro: [
        'The score is a plain sum of points. Every signal that changed it is recorded in the order it was applied, and the points add up to the score. That is why the page can show "all listings and their scores". No model is involved.',
        'Notice that "wildlife crossing" and "wildlife" are two search words and both are found in the title, so each earns 12 points. Overlapping words count twice. That is a known quirk of a simple scoring rule, and one reason the list is called a starting point.'
      ],
      blocks: [
        {
          label: 'The inputs: a listing (only the fields scoring reads), the profile, and the date', lang: 'json', schema: 'ScoreInput',
          code: JSON.stringify({
            now: '2026-12-07',
            profile: {
              projectTypes: [{ value: 'wildlife_connectivity', quote: 'wildlife crossing' }],
              applicantType: { value: 'county', quote: 'county road commission' },
              federalAskUsd: { value: 4000000, quote: '$4 million' },
              terms: ['wildlife crossing', 'wildlife']
            },
            candidate: {
              title: 'Wildlife Crossings Pilot Program',
              status: 'posted',
              description: 'Funds projects that reduce wildlife-vehicle collisions on roads.',
              fundingCategories: ['transportation'],
              applicantTypes: ['state_governments', 'county_governments'],
              closeDate: '2027-01-15',
              awardCeiling: 5000000,
              isCostSharing: true
            }
          }, null, 2)
        },
        {
          label: 'What scoreCandidate returns for it (checked against the real function)', lang: 'json', schema: 'ScoreResult',
          code: JSON.stringify({
            score: 48,
            match: 'likely',
            parts: [
              { label: '“wildlife crossing” in the title', points: 12 },
              { label: '“wildlife” in the title', points: 12 },
              { label: 'Tagged as a transportation program', points: 8 },
              { label: 'Lists your applicant type', points: 6 },
              { label: 'Open for applications', points: 6 },
              { label: 'Maximum award covers your request', points: 4 }
            ],
            watchOuts: ['The listing says cost sharing or matching funds are required']
          }, null, 2)
        },
        {
          label: 'Earlier editions of one program fold into one entry (familyKey, checked against the real function)', lang: 'json', schema: 'FamilyKeys',
          code: JSON.stringify([
            { title: 'Wildlife Crossings Pilot Program FY2025', key: 'wildlife crossings pilot program' },
            { title: 'Wildlife Crossings Pilot Program FY2026', key: 'wildlife crossings pilot program' },
            { title: 'Bridge Investment Program (FYs 2024 through 2026)', key: 'bridge investment program' }
          ], null, 2)
        }
      ],
      table: [
        { name: 'candidate', type: 'SearchCandidate', who: 'api', check: 'already parsed and validated by parseSearchResponse before scoring' },
        { name: 'parts[]', type: 'label and points', who: 'code', check: 'every signal is recorded; the points add up to the score (a test checks the sum)' },
        { name: 'match', type: '"likely" | "weaker"', who: 'code', check: 'likely only when a project word matched (and a program for a different mode has it in its title)' },
        { name: 'watchOuts', type: 'string[]', who: 'code', check: 'written from API fields, never by a model' }
      ],
      links: [{ href: '/learn/find-grants.html#scoring', text: 'Find grants: scoring' }]
    },

    // ---------------------------------------------------------------- Prepare
    'prepare-state': {
      kicker: 'Prepare · what the page polls',
      title: 'The prepare job status',
      intro: [
        'POST /api/nofo/prepare and GET /api/nofo/prepare/:id both answer with this one object (inside the usual envelope: { success: true, data: ... }). The page does not look at logs or at the other process. It reads this and nothing else.',
        'The message is plain language written by code, never copied from a process or a model, so it is safe to show on screen.'
      ],
      blocks: [
        {
          label: 'While the slow step runs', lang: 'json', schema: 'PrepareState', illustrative: true,
          code: JSON.stringify({
            opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4',
            status: 'extracting',
            message: 'Reading the notice with the language model to extract its requirements. This is the slow step and can take several minutes…',
            partial: false,
            failedStep: null,
            error: null,
            startedAt: '2026-11-02T15:04:05.000Z',
            finishedAt: null,
            requirements: null
          }, null, 2)
        },
        {
          label: 'When it failed', lang: 'json', schema: 'PrepareState', illustrative: true,
          code: JSON.stringify({
            opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4',
            status: 'failed',
            message: 'No document for this opportunity could be read, so it cannot be assessed.',
            partial: false,
            failedStep: 'ingest',
            error: 'No document for this opportunity could be read, so it cannot be assessed.',
            startedAt: '2026-11-02T15:04:05.000Z',
            finishedAt: '2026-11-02T15:04:41.000Z',
            requirements: null
          }, null, 2)
        },
        {
          label: 'When it is ready (some requirements may be missing)', lang: 'json', schema: 'PrepareState', illustrative: true,
          code: JSON.stringify({
            opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4',
            status: 'ready',
            message: 'Ready, but the requirement extraction is incomplete, so some requirements may be missing from the assessment.',
            partial: true,
            failedStep: null,
            error: null,
            startedAt: '2026-11-02T15:04:05.000Z',
            finishedAt: '2026-11-02T15:11:30.000Z',
            requirements: 38
          }, null, 2)
        }
      ],
      table: [
        { name: 'status', type: '"idle" | "ingesting" | "extracting" | "ready" | "failed"', who: 'code', check: 'the page keeps asking while it is ingesting or extracting, and stops on the other three' },
        { name: 'message', type: 'string', who: 'code', check: 'chosen from a fixed list of sentences in manager.ts' },
        { name: 'partial', type: 'boolean', who: 'code', check: 'true when the requirements on disk say extraction did not cover every document' },
        { name: 'failedStep', type: '"ingest" | "extract" | null', who: 'code', check: 'set only when status is failed' },
        { name: 'error', type: 'string | null', who: 'code', check: 'the process\'s own last "Error: ..." line (at most 300 characters) or a fixed sentence; never keys, headers or response content' },
        { name: 'startedAt, finishedAt', type: 'ISO time | null', who: 'code', check: 'the page uses startedAt for its "elapsed" clock' },
        { name: 'requirements', type: 'number | null', who: 'code', check: 'counted from the requirements file on disk, never taken from a process' }
      ],
      links: [{ href: '/learn/prepare-jobs.html#status', text: 'Preparing an opportunity: the status' }, { href: '/learn/glossary.html#polling', text: 'Polling' }]
    },
    'prepare-outcomes': {
      kicker: 'Prepare · what each exit code leads to',
      title: 'From exit codes to a status',
      intro: [
        'When a step\'s process ends, the manager sees only an exit code (and whether it was stopped for running too long). These cases were run through the real PrepareManager with a fake process runner, so each row is what the code really does.',
        'Exit code 3 is the interesting one: it means "finished, but only partly". The manager does not guess from the code. It looks at the requirements file on disk.'
      ],
      blocks: [
        {
          label: 'Cases (a test runs every one through the real manager)', lang: 'json', schema: 'PrepareOutcomes', illustrative: true,
          code: JSON.stringify([
            { name: 'everything works', ingest: { exitCode: 0 }, extract: { exitCode: 0 }, onDisk: 'complete', status: 'ready', failedStep: null, partial: false, shows: 'Ready to assess.' },
            { name: 'extract ends with 3 and the file says partial', ingest: { exitCode: 0 }, extract: { exitCode: 3 }, onDisk: 'partial', status: 'ready', failedStep: null, partial: true, shows: 'extraction is incomplete' },
            { name: 'ingest ends with 3: nothing could be read', ingest: { exitCode: 3 }, extract: null, onDisk: 'none', status: 'failed', failedStep: 'ingest', partial: false, shows: 'No document for this opportunity could be read' },
            { name: 'ingest ends with any other non-zero code', ingest: { exitCode: 2, errorLine: 'The grants API did not answer.' }, extract: null, onDisk: 'none', status: 'failed', failedStep: 'ingest', partial: false, shows: 'The grants API did not answer.' },
            { name: 'ingest runs too long and is stopped', ingest: { exitCode: null, timedOut: true }, extract: null, onDisk: 'none', status: 'failed', failedStep: 'ingest', partial: false, shows: 'took too long' },
            { name: 'extract ends with 4: no notice in the package', ingest: { exitCode: 0 }, extract: { exitCode: 4 }, onDisk: 'none', status: 'failed', failedStep: 'extract', partial: false, shows: 'do not include its notice of funding' },
            { name: 'extract says 0 but no requirements were written', ingest: { exitCode: 0 }, extract: { exitCode: 0 }, onDisk: 'none', status: 'failed', failedStep: 'extract', partial: false, shows: 'Preparing this opportunity failed.' }
          ], null, 2)
        }
      ],
      table: [
        { name: 'ingest, extract', type: '{ exitCode, timedOut?, errorLine? }', who: 'code', check: 'what the process runner reports; the fake runner in the test reports exactly these' },
        { name: 'onDisk', type: '"none" | "complete" | "partial"', who: 'code', check: 'what the requirements file holds when the extract step ends' },
        { name: 'status, failedStep, partial, shows', type: 'what the job ends as', who: 'code', check: 'compared with the real manager\'s answer by the test' }
      ],
      links: [{ href: '/learn/prepare-jobs.html#exit-codes', text: 'Preparing an opportunity: exit codes' }, { href: '/learn/glossary.html#exit-code', text: 'Exit code' }]
    },

    // ---------------------------------------------------------------- Documents to requirements
    'package-layout': {
      kicker: 'Ingest · what is stored on disk',
      title: 'One folder per opportunity',
      intro: [
        'Everything the app knows about an opportunity lives in plain files under data/opportunities/<uuid>/. There is no database. The folder name is the validated UUID; every file name inside is made by the server, never taken from a download.',
        'The manifest is the index. It has one row for each document with where it came from, how the download went, what the content really is, and whether it could be read.'
      ],
      blocks: [
        {
          label: 'The folder (the names are fixed by the store)', lang: 'text', illustrative: true,
          code: [
            'data/opportunities/41eb2492-6242-49f8-89ae-17d15c068be4/',
            '  opportunity.json        what the grants API said about the opportunity',
            '  manifest.json           one row per document, plus the package coverage',
            '  documents/',
            '    sg-700e33fa-537c-4ce9-ad26-e8aaf6313c7d/',
            '      original.pdf        the exact bytes that were downloaded',
            '      normalized.json     the text of the document, page by page',
            '  requirements.json       the extracted requirements, each with a verified quote',
            '  stages.json             the question stages planned for this grant',
            '  supplemental.json       (optional, by hand) extra sources and authority overrides',
            '  supplemental/           (optional, by hand) files placed here for supplemental.json'
          ].join('\n')
        },
        {
          label: 'One row of manifest.json (values made up for this page)', lang: 'json', schema: 'ManifestDocument', illustrative: true,
          code: JSON.stringify({
            documentId: 'sg-700e33fa-537c-4ce9-ad26-e8aaf6313c7d',
            origin: 'simpler_attachment',
            title: 'Notice of Funding Opportunity',
            fileName: 'NOFO_ITSE.pdf',
            declaredMimeType: 'application/pdf',
            detectedType: 'pdf',
            sizeBytes: 482113,
            sha256: 'a3f1c5d97e2b4c80b6d1e9f3a47c2d5e8f0b1a2c3d4e5f60718293a4b5c6d7e8',
            sourceAttachmentId: '700e33fa-537c-4ce9-ad26-e8aaf6313c7d',
            sourceUpdatedAt: '2026-09-12T14:03:00Z',
            sourceSizeBytes: 482113,
            originalUrl: 'https://files.example.gov/nofo/NOFO_ITSE.pdf',
            urlKind: 'presigned',
            retrievedAt: '2026-11-02T15:04:20.000Z',
            retrievalMethod: 'api_download',
            storedFile: 'documents/sg-700e33fa-537c-4ce9-ad26-e8aaf6313c7d/original.pdf',
            normalizedFile: 'documents/sg-700e33fa-537c-4ce9-ad26-e8aaf6313c7d/normalized.json',
            authority: 'controlling',
            authorityMethod: 'heuristic',
            authorityReason: 'heuristic: matched "nofo" (candidate controlling document; confirm)',
            retrieval: { status: 'downloaded' },
            processing: { status: 'parsed', processorId: 'pdfjs-text', processorVersion: '1', pages: 42 },
            notes: []
          }, null, 2)
        },
        {
          label: 'The package coverage (computed from the rows)', lang: 'json', schema: 'Coverage', illustrative: true,
          code: JSON.stringify({
            status: 'partial',
            reasons: ['Budget template.xlsx: unsupported format, registered but not parsed (Excel workbook (.xlsx): registered, not parsed in this milestone.).'],
            completenessNote: 'Completeness against the full official package cannot be verified: only the attachments Simpler.Grants.gov lists (plus any curated supplemental sources) were processed. Agencies may publish FAQs, checklists or amendments elsewhere.'
          }, null, 2)
        }
      ],
      table: [
        { name: 'detectedType', type: '"pdf" | "html" | "zip" | "ole" | "text" | "unknown"', who: 'code', check: 'decided from the first bytes of the file, never from its name or declared type' },
        { name: 'sha256', type: 'hex string', who: 'code', check: 'the fingerprint of the stored bytes; re-checked before a cached file is reused' },
        { name: 'originalUrl', type: 'string | null', who: 'code', check: 'the address with its query string removed, so a temporary signature is never saved' },
        { name: 'authority', type: '"controlling" | "official_guidance" | "metadata" | "unclassified"', who: 'code', check: 'a word-pattern guess on the file name and description (a triage aid), unless a person overrides it' },
        { name: 'retrieval.status', type: '"downloaded" | "cached" | "failed" | "skipped_too_large" | "skipped_unsafe" | "manual_required" | "removed_upstream"', who: 'code', check: 'one honest word for how getting the file went' },
        { name: 'processing.status', type: '"parsed" | "unsupported_format" | "parse_failed" | "empty_text" | "not_attempted"', who: 'code', check: 'one honest word for whether its text could be read' },
        { name: 'coverage.status', type: '"none" | "partial" | "api_listed_processed"', who: 'code', check: 'there is deliberately no "complete": the best result only says every attachment that was listed was read' }
      ],
      links: [{ href: '/learn/documents-to-requirements.html#store', text: 'Documents to requirements: the file store' }]
    },
    'normalized-document': {
      kicker: 'Ingest · what the parsers produce',
      title: 'The normalized text of a document',
      intro: [
        'Whatever the original format, the parsers produce one of two shapes: pages (for a PDF) or sections (for a web page or Word file). Everything after this step works on these shapes, so the rest of the app never needs to know how to read a PDF.',
        'The text keeps its original wording. Cleaning (case, hyphens, spacing) happens only when two pieces of text are compared.'
      ],
      blocks: [
        {
          label: 'A PDF: pages (text shortened)', lang: 'json', schema: 'NormalizedDocument', illustrative: true,
          code: JSON.stringify({
            schemaVersion: 1, documentId: 'sg-700e33fa-537c-4ce9-ad26-e8aaf6313c7d', processorId: 'pdfjs-text', processorVersion: '1', warnings: [],
            kind: 'pdf', pageCount: 2,
            pages: [
              { page: 1, text: 'Eligible applicants are states,\ncounties and cities. Applicants must have a DUNS number\nregistered in SAM.gov before the deadline.', headings: [{ text: 'Eligibility', level: 1 }] },
              { page: 2, text: 'The minimum award is $5 million for\ncapital projects.', headings: [] }
            ]
          }, null, 2)
        },
        {
          label: 'A web page or Word file: sections', lang: 'json', schema: 'NormalizedDocument', illustrative: true,
          code: JSON.stringify({
            schemaVersion: 1, documentId: 'sup-faq-1a2b3c4d', processorId: 'cheerio-sections', processorVersion: '1', warnings: [],
            kind: 'html', title: 'Frequently asked questions', sourceUrl: 'https://example.gov/faq',
            sections: [{ id: 's1', heading: 'Who can apply?', level: 2, text: 'Tribal governments may apply directly to the program.' }],
            links: [{ text: 'Apply on Grants.gov', url: 'https://www.grants.gov' }]
          }, null, 2)
        }
      ],
      table: [
        { name: 'kind', type: '"pdf" | "html"', who: 'code', check: 'a Word file is turned into the "html" shape (sections)' },
        { name: 'pages[].page', type: 'integer from 1', who: 'code', check: 'the number a citation will point to' },
        { name: 'sections[].id', type: 'string', who: 'code', check: 'made by the parser; a citation to a web page or Word file points to one of these ids' },
        { name: 'processorId, processorVersion', type: 'string', who: 'code', check: 'which parser and which version made this; a new version means the file is parsed again' }
      ],
      links: [{ href: '/learn/documents-to-requirements.html#parse', text: 'Documents to requirements: parsing' }]
    },
    'download-checks': {
      kicker: 'Ingest · trusting nothing about a download',
      title: 'Address checks and file-type checks',
      intro: [
        'Before any bytes are requested, the address is checked. After they arrive, the content (not the name) decides what the file is. Both lists below were run through the real functions (assertSafeUrl and detectType) by a test.'
      ],
      blocks: [
        {
          label: 'Which addresses are allowed', lang: 'json', schema: 'UrlChecks', illustrative: true,
          code: JSON.stringify([
            { url: 'https://example.gov/doc.pdf', allowed: true },
            { url: 'http://example.gov/doc.pdf', allowed: false, kind: 'not_https' },
            { url: 'https://localhost/doc.pdf', allowed: false, kind: 'blocked_host' },
            { url: 'https://10.0.0.5/doc.pdf', allowed: false, kind: 'blocked_host' },
            { url: 'https://user:secret@example.gov/doc.pdf', allowed: false, kind: 'blocked_host' },
            { url: 'https://example.gov:8443/doc.pdf', allowed: false, kind: 'blocked_host' },
            { url: 'https://files.internal/doc.pdf', allowed: false, kind: 'blocked_host' }
          ], null, 2)
        },
        {
          label: 'What a file really is (from its first bytes)', lang: 'json', schema: 'SniffCases', illustrative: true,
          code: JSON.stringify([
            { name: 'starts with the PDF marker', text: '%PDF-1.7\n1 0 obj', detected: 'pdf' },
            { name: 'a little junk, then the PDF marker', text: 'junk\n%PDF-1.4', detected: 'pdf' },
            { name: 'a web page (even if it was called .pdf)', text: '<!DOCTYPE html><html><body>Not found</body></html>', detected: 'html' },
            { name: 'a Word, Excel or ZIP file starts with "PK"', hex: '504b0304', detected: 'zip' },
            { name: 'an old Office file', hex: 'd0cf11e0a1b11ae1', detected: 'ole' },
            { name: 'plain words', text: 'Plain words', detected: 'text' },
            { name: 'binary data that is nothing it knows', hex: '00010203', detected: 'unknown' },
            { name: 'nothing at all', text: '', detected: 'unknown' }
          ], null, 2)
        }
      ],
      table: [
        { name: 'kind', type: 'not_https | blocked_host | too_large | ...', who: 'code', check: 'the reason a download was refused; the message never includes the address\'s query string or any key' },
        { name: 'detected', type: 'DetectedType', who: 'code', check: 'what the content looks like; a mismatch with the declared type is written into the document\'s notes' }
      ],
      links: [{ href: '/learn/documents-to-requirements.html#download', text: 'Documents to requirements: downloading' }]
    },
    'chunk-cases': {
      kicker: 'Extract · cutting a document into batches',
      title: 'How a document becomes batches',
      intro: [
        'A model reads a limited amount at a time, so each document is cut into batches of at most 6 pages (or sections) and 16,000 characters. The last page of one batch is repeated at the start of the next, so a requirement that crosses a boundary is seen whole. A batch id says which units it holds, such as sg-demo:p6-p11.',
        'The rows below were run through the real makeBatches function by a test. A page here is a number of characters (written as lines of about 1,000 characters).'
      ],
      blocks: [
        {
          label: 'Cases', lang: 'json', schema: 'ChunkCases', illustrative: true,
          code: JSON.stringify([
            { name: 'a short document', pages: [1000, 1000, 1000, 1000], batches: [{ id: 'sg-demo:p1-p4', overlap: 0 }] },
            { name: 'fourteen pages: at most 6 units a batch', pages: [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000], batches: [{ id: 'sg-demo:p1-p6', overlap: 0 }, { id: 'sg-demo:p6-p11', overlap: 1 }, { id: 'sg-demo:p11-p14', overlap: 1 }] },
            { name: 'big pages: at most 16,000 characters a batch', pages: [9000, 9000, 9000], batches: [{ id: 'sg-demo:p1-p1', overlap: 0 }, { id: 'sg-demo:p1-p2', overlap: 1 }, { id: 'sg-demo:p2-p3', overlap: 1 }] },
            { name: 'one huge page is cut on line breaks first', pages: [40000], batches: [{ id: 'sg-demo:p1.1-p1.1', overlap: 0 }, { id: 'sg-demo:p1.1-p1.2', overlap: 1 }, { id: 'sg-demo:p1.2-p1.3', overlap: 1 }] }
          ], null, 2)
        }
      ],
      table: [
        { name: 'id', type: 'string', who: 'code', check: '<documentId>:<first unit>-<last unit>; a split batch gets /a and /b' },
        { name: 'overlap', type: 'number', who: 'code', check: 'how many units at the start are repeated from the batch before (context only)' }
      ],
      links: [{ href: '/learn/documents-to-requirements.html#batches', text: 'Documents to requirements: batches' }]
    },
    'wire-requirement': {
      kicker: 'Extract · what the model returns',
      title: 'The model\'s answer for one batch',
      intro: [
        'The model is asked for JSON in a fixed, flat shape: no nulls (an unused number is 0, an unused word is ""), because that works best with structured outputs. The answer arrives as a string. Code parses it, checks the outer shape, and then checks each requirement on its own, so one bad item does not throw away the batch.',
        'Everything in it is a claim, not a fact. The quote, the page and the number are what code will check next.'
      ],
      blocks: [
        {
          label: 'A response with two requirements (made up for this page)', lang: 'json', schema: 'WireEnvelope', illustrative: true,
          code: JSON.stringify({
            requirements: [
              {
                category: 'funding', topic: 'minimum_request',
                title: 'Minimum award for capital projects',
                description: 'A capital project must request at least $5 million.',
                mandatory: 'yes', programVariant: 'capital',
                appliesWhen: ['Capital projects'], evidenceNeeded: [],
                check: { kind: 'amount_min', amountUsd: 5000000, pct: 0, values: [], documentKey: '', areaType: 'any', grantCategory: 'capital' },
                ambiguous: false, ambiguityNote: '',
                sources: [{ documentId: 'sg-demo', page: 2, section: '', quote: 'The minimum award is $5 million for capital projects.' }]
              },
              {
                category: 'application', topic: 'registration',
                title: 'SAM.gov registration',
                description: 'Applicants must be registered in SAM.gov before the deadline.',
                mandatory: 'yes', programVariant: 'unspecified',
                appliesWhen: [], evidenceNeeded: ['SAM.gov registration'],
                check: { kind: 'none', amountUsd: 0, pct: 0, values: [], documentKey: '', areaType: 'any', grantCategory: 'any' },
                ambiguous: false, ambiguityNote: '',
                sources: [{ documentId: 'sg-demo', page: 1, section: '', quote: 'Applicants must have a DUNS number registered in SAM.gov before the deadline.' }]
              }
            ]
          }, null, 2)
        }
      ],
      table: [
        { name: 'category, topic', type: 'fixed word lists', who: 'model', check: 'must be one of the allowed words, or the item is dropped' },
        { name: 'mandatory', type: '"yes" | "no" | "unclear"', who: 'model', check: 'turned into true, false or null; two batches that disagree become null and are flagged' },
        { name: 'check', type: 'kind plus a number, a list or a name', who: 'model', check: 'a malformed check is dropped, never repaired; a number must be in the verified quote' },
        { name: 'sources[].quote', type: 'string', who: 'model', check: 'must be found in the stored text of that document (see the quote checks)' },
        { name: 'sources[].page, section', type: 'integer, string', who: 'model', check: 'a guess at where the quote is; code finds the true place and corrects it' }
      ],
      links: [{ href: '/learn/documents-to-requirements.html#extract', text: 'Documents to requirements: extracting' }, { href: '/learn/llm-basics.html#returns', text: 'What the model returns' }]
    },
    'quote-checks': {
      kicker: 'Extract · the central quality gate',
      title: 'Checking a quote against the document',
      intro: [
        'A source the model claims is kept only if code can find its quote in the stored text of a document that is really in the package. Nothing here asks a model.',
        'Comparison is loose on purpose: only letters and digits are compared, in lower case, so differences in spacing, line breaks, hyphenation and punctuation from PDF text do not matter. Wording does.'
      ],
      blocks: [
        {
          label: 'Cases (run through the real verifySource by a test)', lang: 'json', schema: 'QuoteChecks', illustrative: true,
          code: JSON.stringify({
            documents: [
              {
                documentId: 'sg-demo', authority: 'controlling', kind: 'pdf',
                pages: [
                  'Eligible applicants are states,\ncounties and cities. Applicants must have a DUNS number\nregistered in SAM.gov before the deadline.',
                  'The minimum award is $5 million for\ncapital projects. A non-Federal match of at least 20 percent\nis required for all awards, and the match must be committed.'
                ]
              },
              {
                documentId: 'sg-faq', authority: 'official_guidance', kind: 'html',
                sections: [{ id: 's1', heading: 'Who can apply?', text: 'Tribal governments may apply directly to the program.' }]
              }
            ],
            cases: [
              { name: 'quote is on the cited page', claim: { documentId: 'sg-demo', page: 1, section: null, quote: 'Eligible applicants are states, counties and cities.' }, result: 'ok', page: 1, corrected: false },
              { name: 'wrong page cited: code finds the right one', claim: { documentId: 'sg-demo', page: 1, section: null, quote: 'The minimum award is $5 million for capital projects.' }, result: 'ok', page: 2, corrected: true, note: 'model cited page 1; found on page 2' },
              { name: 'no page cited', claim: { documentId: 'sg-demo', page: null, section: null, quote: 'A non-Federal match of at least 20 percent is required for all awards' }, result: 'ok', page: 2, corrected: true, note: 'model cited no page; found on page 2' },
              { name: 'quote runs across a page break', claim: { documentId: 'sg-demo', page: 2, section: null, quote: 'registered in SAM.gov before the deadline. The minimum award is $5 million for capital projects.' }, result: 'ok', page: 1, corrected: false, note: 'quote spans pages 1 and 2' },
              { name: 'the sentence is not in the document (made up)', claim: { documentId: 'sg-demo', page: 2, section: null, quote: 'Applicants must submit a letter of support from the governor.' }, result: 'quote_not_found' },
              { name: 'cited page does not exist', claim: { documentId: 'sg-demo', page: 9, section: null, quote: 'Applicants must submit a letter of support from the governor.' }, result: 'location_out_of_range' },
              { name: 'quote too short to be evidence', claim: { documentId: 'sg-demo', page: 1, section: null, quote: 'Eligible applicants' }, result: 'quote_too_short' },
              { name: 'a document that is not in the package', claim: { documentId: 'sg-other', page: 1, section: null, quote: 'Eligible applicants are states, counties and cities.' }, result: 'unknown_document' },
              { name: 'a web page: right section', claim: { documentId: 'sg-faq', page: null, section: 's1', quote: 'Tribal governments may apply directly to the program.' }, result: 'ok', section: 's1', corrected: false },
              { name: 'a web page: one word changed ("not")', claim: { documentId: 'sg-faq', page: null, section: 's1', quote: 'Tribal governments may not apply directly to the program.' }, result: 'quote_not_found' }
            ]
          }, null, 2)
        },
        {
          label: 'What "loose" means: the comparison key of a piece of text', lang: 'json', schema: 'MatchKeys', illustrative: true,
          code: JSON.stringify([
            { text: 'Non-Federal  “Match”', key: 'nonfederalmatch' },
            { text: 'exam-\nple, 20% (twenty)', key: 'example20twenty' },
            { text: 'Section 4.2(a) — Costs', key: 'section42acosts' }
          ], null, 2)
        },
        {
          label: 'The number check: is the number in the quote?', lang: 'json', schema: 'CheckSupport', illustrative: true,
          code: JSON.stringify([
            { check: { kind: 'amount_min', amountUsd: 5000000, appliesTo: { areaType: 'any', grantCategory: 'capital' } }, quote: 'The minimum award is $5 million for capital projects.', supported: true },
            { check: { kind: 'amount_min', amountUsd: 50000000, appliesTo: { areaType: 'any', grantCategory: 'capital' } }, quote: 'The minimum award is $5 million for capital projects.', supported: false },
            { check: { kind: 'match_min_pct', pct: 20, appliesTo: { areaType: 'any', grantCategory: 'any' } }, quote: 'A non-Federal match of at least 20 percent is required.', supported: true },
            { check: { kind: 'document_required', documentKey: 'benefit_cost_analysis' }, quote: 'A benefit-cost analysis must be submitted.', supported: true }
          ], null, 2)
        }
      ],
      table: [
        { name: 'result', type: '"ok" or a rejection reason', who: 'code', check: 'unknown_document, location_out_of_range, quote_too_short or quote_not_found; every rejection is counted and the first 100 are kept for review' },
        { name: 'corrected', type: 'boolean', who: 'code', check: 'true when the model named the wrong page or section and code found the quote elsewhere in the same document' },
        { name: 'note', type: 'string', who: 'code', check: 'says what was corrected, or that the quote spans a page break' }
      ],
      links: [{ href: '/learn/documents-to-requirements.html#verify', text: 'Documents to requirements: verifying' }, { href: '/learn/glossary.html#verbatim-quote', text: 'Verbatim quote' }]
    },
    'requirement': {
      kicker: 'Extract · what is saved',
      title: 'A stored requirement',
      intro: [
        'After checking and merging, each surviving requirement is saved in requirements.json in this shape. It is the thing the Assess feature reads. It carries its evidence with it: every source has a quote that code found in the document, and the reviewStatus says how much a human has looked at it.',
        'A requirement that came out of the model is never "verified" on its own. It starts as unreviewed, or needs_review when anything in the flow raised a flag.'
      ],
      blocks: [
        {
          label: 'One requirement', lang: 'json', schema: 'Requirement', illustrative: true,
          code: JSON.stringify({
            id: 'req-3fa9c2d1',
            opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4',
            category: 'funding',
            topic: 'minimum_request',
            title: 'Minimum award for capital projects',
            description: 'A capital project must request at least $5 million.',
            mandatory: true,
            programVariant: 'capital',
            appliesWhen: ['Capital projects'],
            evidenceNeeded: [],
            check: { kind: 'amount_min', amountUsd: 5000000, appliesTo: { areaType: 'any', grantCategory: 'capital' } },
            sources: [{
              documentId: 'sg-700e33fa-537c-4ce9-ad26-e8aaf6313c7d', page: 2, section: null,
              quote: 'The minimum award is $5 million for capital projects.',
              authority: 'controlling', verified: true, locationCorrected: true,
              note: 'model cited page 1; found on page 2'
            }],
            reviewStatus: 'needs_review',
            reviewNote: 'a cited location was corrected by code'
          }, null, 2)
        }
      ],
      table: [
        { name: 'id', type: 'req-xxxxxxxx', who: 'code', check: 'a short hash of category, topic and the first quote, so the same requirement keeps its id when extraction runs again' },
        { name: 'mandatory', type: 'true | false | null', who: 'code', check: 'null means unclear or disagreeing: never promoted to a definite answer' },
        { name: 'check', type: 'optional machine-checkable limit', who: 'model', check: 'only kept if its number is in the verified quote; always provisional unless a person marks the requirement verified' },
        { name: 'sources[]', type: '1 or more, each with a quote', who: 'code', check: 'only verified sources are ever stored; the schema says verified: true and nothing else is allowed' },
        { name: 'reviewStatus', type: '"unreviewed" | "needs_review" | "verified"', who: 'code', check: 'set by code; only a human changes it to verified' }
      ],
      links: [{ href: '/learn/documents-to-requirements.html#merge', text: 'Documents to requirements: merging and saving' }, { href: '/learn/glossary.html#provisional', text: 'Provisional' }]
    },

    // ---------------------------------------------------------------- Assess
    'fact-checks': {
      kicker: 'Assess · step 2 · the model proposes, code keeps',
      title: 'Which proposed facts survive',
      intro: [
        'The model reads the conversation and proposes facts, each with a quote. Code then keeps a fact only if its quote is in something the applicant said (never the assistant), and a money value only if the number is in that quote. These five cases were run through the real extractFacts function with a pretend model that answers exactly as written.',
        'In this conversation the assistant mentions "$20 million" and the applicant says "$6 million". A model that picks up the assistant\'s number is caught.'
      ],
      blocks: [
        {
          label: 'The conversation and five pretend model answers', lang: 'json', schema: 'FactChecks', illustrative: true,
          code: JSON.stringify({
            messages: [
              { role: 'assistant', content: 'Roughly how much federal funding would you ask for? We often see requests of about $20 million.' },
              { role: 'user', content: 'We are a county. We would ask for about $6 million, and our total project cost is $9 million.' }
            ],
            cases: [
              { name: 'two good facts', model: { applicantType: { present: true, value: 'county', quote: 'We are a county' }, requestedFederalUsd: { present: true, value: 6000000, quote: 'about $6 million' } }, kept: ['applicantType', 'requestedFederalUsd'], rejected: [] },
              { name: 'the quote is the assistant\'s words', model: { requestedFederalUsd: { present: true, value: 20000000, quote: 'requests of about $20 million' } }, kept: [], rejected: [{ key: 'requestedFederalUsd', reason: 'the quote does not appear in anything the applicant said' }] },
              { name: 'the number is not in the quote', model: { requestedFederalUsd: { present: true, value: 9000000, quote: 'about $6 million' } }, kept: [], rejected: [{ key: 'requestedFederalUsd', reason: 'the dollar amount is not in the quoted words' }] },
              { name: 'a fact with no quote', model: { applicantType: { present: true, value: 'county', quote: '' } }, kept: [], rejected: [{ key: 'applicantType', reason: 'no verbatim quote from the applicant' }] },
              { name: 'words the applicant never said', model: { areaType: { present: true, value: 'rural', quote: 'in a rural area' } }, kept: [], rejected: [{ key: 'areaType', reason: 'the quote does not appear in anything the applicant said' }] }
            ]
          }, null, 2)
        }
      ],
      table: [
        { name: 'present, value, quote', type: 'one per fact key', who: 'model', check: 'the model must give the applicant\'s own words; present: false means "not stated"' },
        { name: 'kept', type: 'fact keys', who: 'code', check: 'stored as { value, provenance: "user", quote }; the provenance can only be "user"' },
        { name: 'rejected', type: '{ key, reason }', who: 'code', check: 'shown to a developer and counted on screen, never presented as a fact' }
      ],
      links: [{ href: '/learn/assess.html#facts', text: 'Assess: facts with proof' }, { href: '/learn/glossary.html#verbatim-quote', text: 'Verbatim quote' }]
    },
    'check-cases': {
      kicker: 'Assess · step 3 · plain code, no model',
      title: 'How an exact check decides',
      intro: [
        'A requirement with a machine-checkable limit is judged by plain code on the facts the applicant stated. These cases were run through the real evaluateCheck function. Read the status, and look at what is missing when the status is unknown.',
        'Missing information is always "unknown". It is never a pass and never a fail. A required document that does not exist yet is a preparation gap (gap: true), not an eligibility conflict.'
      ],
      blocks: [
        {
          label: 'Cases (facts are in whole dollars)', lang: 'json', schema: 'CheckCases', illustrative: true,
          code: JSON.stringify([
            { name: 'a $5 million minimum, the request is $6 million', requirement: { topic: 'minimum_request', check: { kind: 'amount_min', amountUsd: 5000000, appliesTo: { areaType: 'any', grantCategory: 'any' } } }, facts: { requestedFederalUsd: 6000000 }, status: 'supported', gap: false, missing: [] },
            { name: 'the same minimum, the request is $4 million', requirement: { topic: 'minimum_request', check: { kind: 'amount_min', amountUsd: 5000000, appliesTo: { areaType: 'any', grantCategory: 'any' } } }, facts: { requestedFederalUsd: 4000000 }, status: 'conflict', gap: false, missing: [] },
            { name: 'the request has not been stated', requirement: { topic: 'minimum_request', check: { kind: 'amount_min', amountUsd: 5000000, appliesTo: { areaType: 'any', grantCategory: 'any' } } }, facts: {}, status: 'unknown', gap: false, missing: ['requestedFederalUsd'] },
            { name: 'a minimum for capital projects, and the category is not stated', requirement: { topic: 'minimum_request', check: { kind: 'amount_min', amountUsd: 5000000, appliesTo: { areaType: 'any', grantCategory: 'capital' } } }, facts: { requestedFederalUsd: 6000000 }, status: 'unknown', gap: false, missing: ['grantCategory'] },
            { name: 'a minimum for capital projects, and this is a planning project', requirement: { topic: 'minimum_request', check: { kind: 'amount_min', amountUsd: 5000000, appliesTo: { areaType: 'any', grantCategory: 'capital' } } }, facts: { requestedFederalUsd: 6000000, grantCategory: 'planning' }, applicability: 'not_applicable', status: 'unknown', gap: false, missing: [] },
            { name: 'a required benefit-cost analysis that has not been done', requirement: { topic: 'benefit_cost_analysis', category: 'application', check: { kind: 'document_required', documentKey: 'benefit_cost_analysis' } }, facts: { bcaCompleted: false }, status: 'conflict', gap: true, missing: [] },
            { name: 'a 20 percent minimum match; $3 million of $20 million is 15 percent', requirement: { topic: 'non_federal_match', check: { kind: 'match_min_pct', pct: 20, appliesTo: { areaType: 'any', grantCategory: 'any' } } }, facts: { nonFederalMatchUsd: 3000000, totalProjectCostUsd: 20000000 }, status: 'conflict', gap: false, missing: [] },
            { name: 'over an 80 percent federal share, and the requirement mentions an exception', requirement: { topic: 'federal_share', description: 'Federal share may not exceed 80 percent unless an exception applies.', check: { kind: 'federal_share_max_pct', pct: 80, appliesTo: { areaType: 'any', grantCategory: 'any' } } }, facts: { requestedFederalUsd: 9000000, totalProjectCostUsd: 10000000 }, status: 'needs_specialist_review', gap: false, missing: [] },
            { name: 'over an 80 percent share, no exception mentioned', requirement: { topic: 'federal_share', description: 'Federal share may not exceed 80 percent.', check: { kind: 'federal_share_max_pct', pct: 80, appliesTo: { areaType: 'any', grantCategory: 'any' } } }, facts: { requestedFederalUsd: 9000000, totalProjectCostUsd: 10000000 }, status: 'conflict', gap: false, missing: [] },
            { name: 'a city, and a list of "States" and "Tribal governments"', requirement: { category: 'eligibility', topic: 'applicant_type', check: { kind: 'applicant_type_in', values: ['States', 'Tribal governments'] } }, facts: { applicantType: 'city' }, status: 'needs_specialist_review', gap: false, missing: [] }
          ], null, 2)
        },
        {
          label: 'The arithmetic behind the shares (it states every assumption)', lang: 'json', schema: 'Arithmetic', illustrative: true,
          code: JSON.stringify([
            { facts: { requestedFederalUsd: 6000000, totalProjectCostUsd: 20000000 }, federalSharePct: 30, nonFederalSharePct: null, totalSource: 'stated', consistency: 'incomplete', assumptions: ['Assumes no other federal funds, since none were stated.'] },
            { facts: { requestedFederalUsd: 6000000, nonFederalMatchUsd: 4000000 }, federalSharePct: 60, nonFederalSharePct: 40, totalSource: 'implied', consistency: 'incomplete', assumptions: ['Assumes no other federal funds, since none were stated.', 'Total project cost not stated; using the sum of the stated amounts ($10,000,000).'] },
            { facts: { requestedFederalUsd: 6000000, nonFederalMatchUsd: 4000000, totalProjectCostUsd: 12000000 }, federalSharePct: 50, nonFederalSharePct: 33.33, totalSource: 'stated', consistency: 'inconsistent', assumptions: ['Assumes no other federal funds, since none were stated.'] }
          ], null, 2)
        }
      ],
      table: [
        { name: 'status', type: '"supported" | "conflict" | "unknown" | "needs_specialist_review"', who: 'code', check: 'the answer; "needs_specialist_review" is used when a number alone cannot settle it (an exception, or a list in free words)' },
        { name: 'gap', type: 'boolean', who: 'code', check: 'true for a deliverable that does not exist yet; shown as something to prepare, not as a disqualifier' },
        { name: 'missing', type: 'fact keys', who: 'code', check: 'the facts that would let this be evaluated; they drive the follow-up questions' },
        { name: 'federalSharePct', type: 'number | null', who: 'code', check: '(request + other federal funds) / total; the total is the stated one, or the sum of the stated amounts, and the assumption is shown' }
      ],
      links: [{ href: '/learn/assess.html#checks', text: 'Assess: exact checks' }, { href: '/learn/glossary.html#provisional', text: 'Provisional' }]
    },
    'interpret-checks': {
      kicker: 'Assess · step 3 · the model reads, code checks it',
      title: 'What happens to the model\'s readings',
      intro: [
        'Some requirements are free text that code cannot compute ("is this project type allowed?"). For those the model is shown only the free-text facts (never money amounts) and returns a status and a sentence for each. Code then checks the answer. These cases are a pretend model answer for four requirements, run through the real interpretBatch.',
        'A decisive answer ("supported" or "conflict") must name stated facts it relied on. Without one, it becomes "unknown". An id that was not asked about, or one that is repeated, is ignored.'
      ],
      blocks: [
        {
          label: 'Stated facts, the model\'s answer, and what code kept', lang: 'json', schema: 'InterpretChecks', illustrative: true,
          code: JSON.stringify({
            facts: { projectDescription: 'We will upgrade traffic signals at 40 intersections.', applicantType: 'city' },
            asked: ['req-00000001', 'req-00000002', 'req-00000003', 'req-00000004'],
            model: [
              { requirementId: 'req-00000001', status: 'supported', explanation: 'Signal upgrades are an allowed project type.', factsUsed: ['projectDescription'] },
              { requirementId: 'req-00000002', status: 'conflict', explanation: 'Looks ineligible.', factsUsed: [] },
              { requirementId: 'req-00000003', status: 'supported', explanation: 'Fine.', factsUsed: ['requestedFederalUsd'] },
              { requirementId: 'req-99999999', status: 'supported', explanation: 'An invented id.', factsUsed: ['projectDescription'] },
              { requirementId: 'req-00000001', status: 'conflict', explanation: 'A repeat of an id.', factsUsed: ['projectDescription'] },
              { requirementId: 'req-00000004', status: 'needs_specialist_review', explanation: 'Depends on a legal reading.', factsUsed: ['applicantType'] }
            ],
            kept: {
              'req-00000001': 'supported',
              'req-00000002': 'unknown',
              'req-00000003': 'unknown',
              'req-00000004': 'needs_specialist_review'
            },
            notKept: ['req-99999999']
          }, null, 2)
        }
      ],
      table: [
        { name: 'facts', type: 'free-text facts only', who: 'you', check: 'money amounts and yes/no deliverables are never sent to the model; code judges them' },
        { name: 'model[]', type: 'requirementId, status, explanation, factsUsed', who: 'model', check: 'a decisive status needs a fact it used that was really provided' },
        { name: 'kept', type: 'requirementId to status', who: 'code', check: 'req-00000002 said "conflict" but named no fact, so it is unknown; req-00000003 named a fact that was never provided' },
        { name: 'notKept', type: 'requirement ids', who: 'code', check: 'invented and repeated ids are dropped' }
      ],
      links: [{ href: '/learn/assess.html#interpret', text: 'Assess: the model reads free text' }]
    },
    'answer-effects': {
      kicker: 'Assess · detail questions',
      title: 'What an answer can and cannot change',
      intro: [
        'The applicant can answer detail questions made from the notice\'s own requirements. An answer is the applicant\'s own statement. It is never checked against the notice, so it is always provisional, and it only changes a requirement that is still unknown. These cases were run through the real applyAnswers.',
        'Look at the fifth and sixth rows: an exact check by code, or a model\'s reading, is never overridden by a yes.'
      ],
      blocks: [
        {
          label: 'Cases', lang: 'json', schema: 'AnswerCases', illustrative: true,
          code: JSON.stringify([
            { name: 'yes to an unknown readiness item', finding: { category: 'readiness', status: 'unknown', method: 'none' }, answer: { answer: 'yes' }, status: 'supported', gap: false, method: 'answer' },
            { name: 'no to an unknown readiness item', finding: { category: 'readiness', status: 'unknown', method: 'none' }, answer: { answer: 'no' }, status: 'conflict', gap: true, method: 'answer' },
            { name: 'no to an unknown eligibility item', finding: { category: 'eligibility', status: 'unknown', method: 'none' }, answer: { answer: 'no' }, status: 'conflict', gap: false, method: 'answer' },
            { name: 'not sure', finding: { category: 'readiness', status: 'unknown', method: 'none' }, answer: { answer: 'unsure' }, status: 'unknown', gap: false, method: 'none' },
            { name: 'yes, but code already found a conflict', finding: { category: 'funding', status: 'conflict', method: 'deterministic' }, answer: { answer: 'yes' }, status: 'conflict', gap: false, method: 'deterministic' },
            { name: 'yes, but the model already read a conflict', finding: { category: 'eligibility', status: 'conflict', method: 'llm' }, answer: { answer: 'yes' }, status: 'conflict', gap: false, method: 'llm' },
            { name: 'a choice whose option was marked "does not meet"', finding: { category: 'readiness', status: 'unknown', method: 'none' }, answer: { answer: 'answered', kind: 'choice', option: 1, spec: { type: 'choice', options: [{ label: 'Design is complete', outcome: 'meets' }, { label: 'Design not started', outcome: 'does_not_meet' }] } }, status: 'conflict', gap: true, method: 'answer' },
            { name: 'a number: 25 against "at most 20 percent"', finding: { category: 'readiness', status: 'unknown', method: 'none' }, answer: { answer: 'answered', kind: 'number', number: 25, spec: { type: 'number', comparison: { op: 'at_most', value: 20, unit: 'percent' } } }, status: 'conflict', gap: true, method: 'answer' },
            { name: 'a description', finding: { category: 'readiness', status: 'unknown', method: 'none' }, answer: { answer: 'answered', kind: 'describe', text: 'We have a draft schedule.' }, status: 'needs_specialist_review', gap: false, method: 'answer' }
          ], null, 2)
        }
      ],
      table: [
        { name: 'method', type: '"deterministic" | "llm" | "answer" | "none"', who: 'code', check: '"answer" marks a result that rests on the applicant\'s own statement' },
        { name: 'provisional', type: 'boolean', who: 'code', check: 'always true for an answer; every case above ends provisional' },
        { name: 'gap', type: 'boolean', who: 'code', check: 'a "no" to readiness or application items is a preparation gap, not an eligibility conflict' }
      ],
      links: [{ href: '/learn/assess.html#answers', text: 'Assess: detail questions and answers' }]
    },
    'stage-cases': {
      kicker: 'Assess · the conversation\'s stages',
      title: 'Which stage to ask, and how a plan is repaired',
      intro: [
        'A consultation takes one topic at a time, at most three stages, at most one stage per message. The first block shows which stage is chosen from how many questions are open in each stage. The second shows the model\'s proposed plan after code has checked and repaired it. Both were run through the real code.',
        'In the plan, the model put the money first, invented a requirement id, and left some requirements out. Code ignored the id, placed the missing ones by their category, and pulled everything about who may apply into the first stage.'
      ],
      blocks: [
        {
          label: 'Which stage is asked now (open questions in stages 1, 2 and 3)', lang: 'json', schema: 'PickStage', illustrative: true,
          code: JSON.stringify([
            { open: [3, 2, 4], lastStage: 0, newMessage: true, stage: 1, size: 3, why: 'the first message: start with stage 1' },
            { open: [3, 2, 4], lastStage: 1, newMessage: true, stage: 2, size: 2, why: 'a new message moves on to the next stage' },
            { open: [0, 2, 4], lastStage: 0, newMessage: true, stage: 2, size: 2, why: 'stage 1 has nothing open, so it is skipped' },
            { open: [3, 2, 4], lastStage: 1, newMessage: false, stage: 1, size: 3, why: 're-checking an answer stays in the stage on screen' },
            { open: [12, 0, 0], lastStage: 0, newMessage: true, stage: 1, size: 10, why: 'at most 10 questions in a stage; the rest wait in the Answers drawer' },
            { open: [3, 2, 4], lastStage: 3, newMessage: true, stage: 0, size: 0, why: 'after stage 3 nothing more is asked' }
          ], null, 2)
        },
        {
          label: 'A proposed plan, after the checks', lang: 'json', schema: 'StageCases', illustrative: true,
          code: JSON.stringify({
            requirements: [
              { id: 'req-00000001', category: 'eligibility', title: 'Eligible applicants', description: 'States, cities and counties may apply.' },
              { id: 'req-00000002', category: 'eligibility', title: 'Named states only', description: 'Only the states named in the notice may apply.' },
              { id: 'req-00000003', category: 'funding', title: 'Minimum request', description: 'The minimum request is a set amount.' },
              { id: 'req-00000004', category: 'funding', title: 'Match', description: 'A match is required.' },
              { id: 'req-00000005', category: 'readiness', title: 'Design status', description: 'Design must be underway.' },
              { id: 'req-00000006', category: 'application', title: 'Forms', description: 'Forms must be submitted.' }
            ],
            proposed: {
              stages: [
                { title: 'The money and the match', why: 'Next I would like to check the funding side first.', requirementIds: ['req-00000003', 'req-00000004', 'req-00000002'], questionGroups: ['request', 'costMatch', 'listed'] },
                { title: 'Who may apply', why: 'I want to be sure the notice applies to you.', requirementIds: ['req-00000001', 'req-99999999'], questionGroups: ['applicant'] }
              ]
            },
            result: [
              { title: 'The money and the match', requirementIds: ['req-00000003', 'req-00000004', 'req-00000002', 'req-00000001'], questionGroups: ['request', 'costMatch', 'listed', 'area', 'category', 'applicant'] },
              { title: 'Who may apply', requirementIds: ['req-00000005', 'req-00000006'], questionGroups: ['bca', 'design', 'environmental', 'description'] }
            ],
            rejectedPlan: {
              stages: [
                { title: 'Pass the 50 point test', why: 'Because you are eligible and will win the award.', requirementIds: [], questionGroups: [] },
                { title: 'Who may apply', why: 'I want to be sure the notice applies to you.', requirementIds: ['req-00000001'], questionGroups: ['applicant'] }
              ]
            }
          }, null, 2)
        }
      ],
      table: [
        { name: 'stage, size', type: '0 to 3, number', who: 'code', check: 'stage 0 means nothing is asked; size is at most 10' },
        { name: 'result', type: 'stages with requirement ids and question groups', who: 'code', check: 'every id exists and is placed once; everything about who may apply is in stage 1; anything left out is placed by its category' },
        { name: 'rejectedPlan', type: 'a plan with a promise in its words', who: 'model', check: 'wording that predicts a win or states eligibility fails the text checks, and the whole plan is replaced by the three default stages' }
      ],
      links: [{ href: '/learn/assess.html#stages', text: 'Assess: stages' }]
    },
    'assess-turn-result': {
      kicker: 'Assess · step 5 · what comes back',
      title: 'The result of one Assess turn',
      intro: [
        'One turn returns one large object. The page does not compute anything from it; it shows it. The names tell you who made each part: everything except the reply is written by code.',
        'The example is shortened (most findings and questions are left out) and its values are made up for this page.'
      ],
      blocks: [
        {
          label: 'The top-level fields (shortened)', lang: 'json', illustrative: true,
          code: JSON.stringify({
            opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4',
            opportunity: { title: 'Example funding opportunity', opportunityNumber: 'DOT-EXAMPLE-26-001', status: 'posted' },
            facts: { applicantType: { value: 'city', provenance: 'user', quote: 'We are a city' } },
            newFacts: ['applicantType'],
            rejectedFacts: [],
            derived: { federalSharePct: null, consistency: { status: 'incomplete', message: 'Not enough amounts have been given to check that the numbers add up.' } },
            findings: ['(one Finding for each requirement; see "A finding")'],
            notApplicable: [{ requirementId: 'req-00000005', title: 'Planning grants', reason: 'applies to planning projects; this is a capital project' }],
            questions: ['(at most 10, from one stage)'],
            openDetails: ['(other questions that can be answered from the Answers drawer)'],
            questionRound: { round: 1, of: 3, open: 14, later: 9, stage: { index: 1, title: 'Who you are and whether the notice applies to you', why: 'I want to be sure the notice applies to your organization before we talk about the money.', source: 'default' } },
            changes: null,
            answers: {},
            advisory: { label: 'Preliminary assessment', standing: { line: 'Nothing you have told me stands in the way so far, but 12 requirements cannot be checked until I know more.', workable: 1, attention: 0, unknown: 12 }, headline: 'Of 13 requirements considered: 1 condition that looks supported by what you stated, 12 not yet evaluated.' },
            reply: { source: 'code', text: '(the conversational reply, labelled with who wrote it)', mentions: [], fallbackReason: 'no_model' },
            requirements: { status: 'complete', total: 21, needsReview: 6, verified: 0 },
            warnings: []
          }, null, 2)
        }
      ],
      table: [
        { name: 'facts, answers', type: 'state to send back', who: 'code', check: 'the page stores them and sends them with the next message; the server re-validates every one' },
        { name: 'findings, notApplicable, derived', type: 'the comparison', who: 'code', check: 'plain code on the facts, except the free-text readings, which are provisional' },
        { name: 'questions, openDetails, questionRound', type: 'what to ask next', who: 'code', check: 'fixed templates; detail questions are worded by a model under code checks' },
        { name: 'changes', type: '{ settled, concerns, line }', who: 'code', check: 'a diff of statuses against the ones the page sent back' },
        { name: 'advisory', type: 'standing, headline, next steps, disclaimer', who: 'code', check: 'built from the findings; never calls a model, and always says "Preliminary assessment"' },
        { name: 'reply', type: '{ source, text, mentions }', who: 'model', check: 'the one model-written piece: checked in code, replaced by a template if it fails, and labelled with its source ("model" or "code")' }
      ],
      links: [{ href: '/learn/assess.html#result', text: 'Assess: the result' }, { href: '/learn/glossary.html#provisional', text: 'Provisional' }]
    },

    // ---------------------------------------------------------------- The browser
    'page-state': {
      kicker: 'The browser · what the page remembers',
      title: 'The state object of the Assess tab',
      intro: [
        'The server keeps nothing between messages, so the page is the only place the conversation exists. It is one plain object, state, in public/js/nofo.js. There is no link between it and the screen: the code that changes it is also the code that redraws.',
        'This is the state in the middle of a conversation (after the applicant has said who they are and what they would request). A test reads the real state object and fails if a key here is missing or extra.'
      ],
      blocks: [
        {
          label: 'The state after one answered message (values shortened)', lang: 'json', schema: 'PageStateKeys', illustrative: true,
          code: JSON.stringify({
            opportunities: ['(the prepared opportunities the server listed, for the drop-down)'],
            opportunityId: '41eb2492-6242-49f8-89ae-17d15c068be4',
            messages: [
              { role: 'user', content: 'We are a city. We would request $15 million.' },
              { role: 'assistant', content: 'Thanks. Is the project on the notice\'s list?\nQuestion: Is it named in the notice?' }
            ],
            windowStart: 0,
            facts: { applicantType: { value: 'city', provenance: 'user', quote: 'We are a city', turn: 0 } },
            skipFacts: [],
            answers: {},
            askedDetails: [{ id: 'req-00000007', covers: ['req-00000007'], question: 'Does the project include a benefit-cost analysis?' }],
            skipDetails: [],
            lastStatuses: { 'req-00000001': 'unknown', 'req-00000002': 'met' },
            questionRound: 1,
            answersOpen: null,
            undoAnswers: null,
            result: '(the last turn\'s whole result, see "The result of a turn")',
            busy: false
          }, null, 2)
        }
      ],
      table: [
        { name: 'messages, windowStart', type: '[{ role, content }], index', who: 'you', check: 'the page adds what the person typed and a short text of each reply; only the newest 12 are sent, and never starting with a reply' },
        { name: 'facts, answers', type: 'objects', who: 'code', check: 'copied from the server\'s answer after every turn, never merged by the page; the server checks each one against the applicant\'s own words again' },
        { name: 'askedDetails, lastStatuses, questionRound', type: 'carried back', who: 'code', check: 'what was asked, each finding\'s last status and which round it is, sent with the next message so it can be read as an answer and compared' },
        { name: 'skipFacts, skipDetails', type: 'ids', who: 'you', check: 'what the person set aside with "I don\'t know yet"' },
        { name: 'opportunities, opportunityId, result', type: 'from the server', who: 'api', check: 'whatever the routes last returned; replaced, never edited' },
        { name: 'answersOpen, undoAnswers, busy', type: 'screen only', who: 'code', check: 'whether the answers section is open, what "Clear all answers" removed (so it can be restored) and whether a turn is running; never sent' }
      ],
      links: [{ href: '/learn/the-browser.html#state', text: 'The browser side: state lives in the page' }, { href: '/learn/assess.html#stateless', text: 'Assess: a stateless conversation' }]
    },

    'demo-recording': {
      kicker: 'The browser · demo mode',
      title: 'A demo recording',
      intro: [
        'Demo mode replays a recorded real run from public/demo/demo-run.json, so a presentation does not need API keys, waiting or cost. A recording is a list of turns. A turn is the exact lines the real server streamed, each with the number of milliseconds since the request started.',
        'On replay the page writes the same lines back with the same gaps (capped so the whole turn takes about two seconds). The page code cannot tell a replay from the real thing, which is why demo mode always shows a "not live" badge.'
      ],
      blocks: [
        {
          label: 'A recording with one Find grants turn (a test runs it through the real validator)', lang: 'json', schema: 'DemoRecording', illustrative: true,
          code: JSON.stringify({
            version: 1,
            recordedAt: '2026-11-02T15:04:05.000Z',
            note: 'Recorded from a real run with the fictional sample project. No real client data.',
            discover: [
              {
                lines: [
                  { t: 0, line: { type: 'progress', id: 'understand', status: 'running', message: 'Reading your project description' } },
                  { t: 850, line: { type: 'progress', id: 'understand', status: 'done', message: 'Read your project description' } },
                  { t: 4210, line: { type: 'result', data: '(the whole result object the real server sent)' } }
                ]
              }
            ],
            assess: [],
            projectDescription: null,
            prepareReady: null
          }, null, 2)
        }
      ],
      table: [
        { name: 'discover, assess', type: 'list of turns', who: 'api', check: 'each turn must end with a "result" or "error" line and have times that never go backwards; the validator rejects a recording that does not' },
        { name: 't', type: 'number (ms)', who: 'code', check: 'milliseconds since the request started; replay turns the gaps into delays, capped and scaled' },
        { name: 'line', type: '{ type: progress | console | result | error, ... }', who: 'api', check: 'exactly what the server wrote, one NDJSON line each' },
        { name: 'projectDescription, prepareReady', type: 'recorded answers, or null', who: 'api', check: 'what the "describe my project" route and a finished Prepare job returned' }
      ],
      links: [{ href: '/learn/the-browser.html#demo', text: 'The browser side: demo mode' }, { href: '/learn/streaming.html', text: 'Streaming progress' }]
    }
  };

  root.LearnShapes = { entries: entries, PROJECT: PROJECT };
})(typeof window !== 'undefined' ? window : globalThis);
