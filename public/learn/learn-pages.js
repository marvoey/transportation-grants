/**
 * The ordered list of learner pages. One place: the sidebar, the previous/next buttons and the tests all read it.
 * Exposes window.LearnPages = { pages, soon }.
 *
 *   pages  the pages that exist, in reading order: { id, file, title, summary, minutes }
 *   soon   pages planned for the next batches: { title, summary } (shown in the sidebar, not linked)
 *
 * `file` is the file name inside public/learn/. `id` is the value of <body data-page="...">.
 */
(function (root) {
  'use strict';

  var pages = [
    { id: 'index', file: 'index.html', title: 'Start here', summary: 'What GrantFlow does, how these pages work, and the order to read them.', minutes: 5 },
    { id: 'project-tour', file: 'project-tour.html', title: 'Tour of the project', summary: 'The folders, the tools (Yarn, TypeScript, ES modules), where settings and secrets come from, and how the server starts, on a laptop and on Vercel.', minutes: 20 },
    { id: 'data-flow', file: 'data-flow.html', title: 'The journey of a request', summary: 'Follow one request from the browser to the server, the grants API and the language model and back, and see the shape of the data at every step.', minutes: 20 },
    { id: 'http-and-express', file: 'http-and-express.html', title: 'HTTP and Express', summary: 'Middleware, routes, validation with Zod, the answer envelope, errors and status codes, rate limits and CORS.', minutes: 25 },
    { id: 'calling-an-api', file: 'calling-an-api.html', title: 'Calling an API', summary: 'How the server talks to Simpler.Grants.gov: keys, timeouts, retries, redirects and checking what comes back.', minutes: 20 },
    { id: 'streaming', file: 'streaming.html', title: 'Streaming progress (NDJSON, not SSE)', summary: 'How a long job reports progress while it runs, why GrantFlow uses newline-delimited JSON, and how it compares with Server-Sent Events.', minutes: 20 },
    { id: 'llm-basics', file: 'llm-basics.html', title: 'Using a language model safely', summary: 'What a model call is, what comes back, prompts and injection, and how code checks facts and words and falls back to templates.', minutes: 30 },
    { id: 'find-grants', file: 'find-grants.html', title: 'Find grants', summary: 'From a description to a ranked short list: the profile, questions, searches, a scoring you can check, and the result.', minutes: 30 },
    { id: 'prepare-jobs', file: 'prepare-jobs.html', title: 'Preparing an opportunity', summary: 'A job that runs in a separate process: three safeguards, a safely started child process, exit codes, a status, and a page that polls.', minutes: 25 },
    { id: 'documents-to-requirements', file: 'documents-to-requirements.html', title: 'Documents to requirements', summary: 'Safe downloads, identifying files by their bytes, parsing, an atomic file store, batches, and the quote check that decides what the model gets to keep.', minutes: 35 },
    { id: 'assess', file: 'assess.html', title: 'Assess a project', summary: 'A stateless conversation: facts with proof, exact checks by code, a checked model reading, unknown versus not eligible, stages, answers and the result.', minutes: 40 },
    { id: 'the-browser', file: 'the-browser.html', title: 'The browser side', summary: 'No framework: scripts and their order, IIFEs, state in the page, safe DOM building, one whole turn, events, the typing effect, dialogs and demo mode.', minutes: 30 },
    { id: 'security', file: 'security.html', title: 'The security checklist', summary: 'Every protection in one list: secrets, requests, files, outgoing calls, programs, the model and the browser, and the gaps the app knowingly has.', minutes: 25 },
    { id: 'glossary', file: 'glossary.html', title: 'Glossary', summary: 'Every term used in these pages, in plain language.', minutes: 5 }
  ];

  var soon = [];

  root.LearnPages = { pages: pages, soon: soon };
})(typeof window !== 'undefined' ? window : globalThis);
