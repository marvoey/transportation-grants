# GrantFlow: overview, setup and usage

Start with the project, not the program. GrantFlow helps a state or local agency with a transportation project work out which federal funding opportunities are worth a look, and what a specific notice of funding opportunity (NOFO) means for them, before they apply.

It has two connected parts in one web app:

- **Find grants.** Describe the project in plain words. The app asks a few follow-up questions (project type, applicant, federal request), searches Simpler.Grants.gov for U.S. Department of Transportation opportunities, and shows a short list with the reasons each may fit and the things to watch out for.
- **Assess a project.** Pick an opportunity whose documents have been prepared and describe the project. The app holds a short consultation in up to three stages (who you are and whether the notice applies, whether the money works, whether you are ready), compares what you said with the notice's requirements, shows what appears supported, what may conflict and what is still unknown, and links each finding to the original passage.

Everything it produces is **preliminary**. It is decision preparation, not an eligibility determination, a recommendation or an award prediction. Missing information is shown as *unknown*, never as a pass or a fail.

## How it works, in short

- Opportunities are identified by a **Simpler.Grants.gov opportunity UUID**. The official documents are downloaded and parsed once ("prepared"), the requirements are extracted with a source quote for each, and everything is stored as local files under `data/opportunities/<uuid>/`.
- A language model is used to read and to word things, never to decide. Code checks every quote, number and document reference, and the findings, questions and advisory are written by code. Wherever the model writes text, code checks it and a template replaces it if it fails. The details, step by step, are in [where the AI model is used and how code checks it](docs/NOFO_AI_USAGE.md).
- The evidence chain is: advisory conclusion → finding → structured requirement → original source document.
- No grant is hard-coded. The FY2026 BUILD notice is the main test case and Wildlife Crossings the second; any prepared opportunity works the same way.

## Quick start

**Prerequisites:** Node.js 22.13 or higher (the PDF reader, `pdfjs-dist`, needs 22.13, and the test runner 22.12), [Yarn](https://yarnpkg.com) 4 (`corepack enable` sets it up from `packageManager` in `package.json`), and these keys in a local `.env` file (never commit it):

| Key | Needed for |
|---|---|
| `SIMPLER_GRANTS_API_KEY` | Searching Simpler.Grants.gov and preparing an opportunity (get one at https://simpler.grants.gov/developers) |
| `ANTHROPIC_API_KEY` | Extracting requirements, and the model-written parts of Find grants and Assess. Without it the pages still run with keyword reading and template text. |

```bash
yarn install
cp .env.example .env      # then edit .env and add your keys
yarn build
yarn start:web            # or: yarn dev:web (auto-reload)
```

Open http://localhost:3000 (change the port with `WEB_PORT`). The Find grants and Assess tabs are on `/chat.html`; Assess is also `chat.html?mode=nofo`, and you can link straight to an opportunity with `chat.html?mode=nofo&opportunity=<uuid>`.

### Preparing an opportunity

In the app, choose **Prepare this opportunity** on a listing (it needs both the Simpler and Anthropic keys, runs one job at a time, and is capped per day by `PREPARE_DAILY_LIMIT`, default 5). Or prepare one from the command line:

```bash
yarn nofo:ingest  <uuid>                 # download and parse the official documents (no model used)
yarn nofo:extract <uuid> --passes 2      # extract requirements with quotes; also plans the assessment stages
yarn nofo:stages  <uuid>                 # (re)plan the stages for this grant only
yarn nofo:eval    <uuid>                 # compare the extraction with a reference set (no model used)
```

An opportunity appears in the Assess selector when its package exists and it has extracted requirements. `data/opportunities/` is a git-ignored cache; commit a small, stable demo package deliberately with `git add -f`. At request time the server only reads those files.

Try the flows without the browser:

```bash
yarn nofo:find   "Our county wants a wildlife crossing where deer are hit"
yarn nofo:assess <uuid> --say "We are a state DOT planning ..."
yarn nofo:stats                                     # what has been prepared
```

## Demo mode

The front end still contains a replay of one recorded run (no API calls, downloads or parsing). It is off by default: open `/chat.html?demo=1` to turn it on and `?demo=0` to turn it off. The choice is remembered in the browser (local storage). `?demo=record` captures a new recording. A small play icon at the bottom-right always says the run is a recording, not live. The presentation pages and presenter windows are not part of this project.

`/docs` shows the project's markdown documents in the browser.

## Learn how it works

`/learn/` is a set of illustrated lessons for developers who are new to API calls, language models and streaming. Each lesson uses real code from this project, with numbered explanations and pop-up boxes for terms, steps in a data flow and the shape of the data. Twelve lessons are written: a tour of the project, the journey of a request, HTTP and Express, calling an API safely, streaming progress (NDJSON, which this app uses instead of Server-Sent Events), using a language model safely, Find grants, preparing an opportunity, documents to requirements, Assess, the browser side and a security checklist, plus a glossary. The floating menu has a "Learn how it works" entry.

The lessons are plain files in `public/learn/` (no build step). Code shown in a lesson is checked against the real source by `src/web/learn.content.test.ts`, so a change to quoted code fails the tests until the lesson is updated. The code highlighter is a committed copy of one file from the pinned dev dependency `@highlightjs/cdn-assets`; run `yarn learn:vendor` after changing its version.

## Configuration

Set in `.env` (see `.env.example` for all of them and their defaults):

| Variable | Purpose |
|---|---|
| `WEB_PORT` | Port of the web server (default 3000) |
| `ANTHROPIC_MODEL`, `ANTHROPIC_EXTRACTION_MODEL`, `ANTHROPIC_EXTRACTION_EFFORT` | Model and effort for every model step (the extraction variables take priority) |
| `ANTHROPIC_BASE_URL` | Route model calls through a gateway instead of api.anthropic.com |
| `SIMPLER_GRANTS_BASE_URL`, `SIMPLER_TIMEOUT_MS`, `SIMPLER_MAX_RETRIES` | Simpler.Grants.gov client |
| `PREPARE_DAILY_LIMIT`, `PREPARE_INGEST_TIMEOUT_MS`, `PREPARE_EXTRACT_TIMEOUT_MS` | The web "prepare" button |
| `NOFO_DATA_DIR`, `NOFO_MAX_DOWNLOAD_BYTES`, `NOFO_MAX_PACKAGE_BYTES` | Where prepared packages live and download caps |
| `CORS_ORIGINS`, `CHAT_RATE_LIMIT_REQUESTS`, `CHAT_RATE_LIMIT_WINDOW_MS`, `LOG_LEVEL` | Web server behaviour |

Applicants should not enter confidential information: the text of a conversation is sent to the model provider for each turn, though the server does not store it or log message text.

## Deploying on Vercel

Vercel runs code as serverless functions, so there is no start command and `yarn start:web` is not used there. Instead `api/index.js` exports the Express app as one function and `vercel.json` sets it up. Vercel runs `yarn build` (the TypeScript compile into `dist/`), serves `public/` as static files, and sends `/api/*` and `/docs` to the function.

- **Environment variables** (Project Settings → Environment Variables): `ANTHROPIC_API_KEY` and `SIMPLER_GRANTS_API_KEY`. Optionally `CORS_ORIGINS` and the rate-limit settings from `.env.example`.
- **Prepared opportunities:** `data/opportunities/` is git-ignored, so a deployment only has the packages that were committed on purpose with `git add -f data/opportunities/<uuid>`. Five are committed (ITSE, Wildlife Crossings, Crash Causal Factors, Recalls and FAA research, about 12 MB); add another the same way. Without any, the Assess selector is empty; demo mode and Find grants still work.
- **What does not work there:** the real **Prepare this opportunity** (it runs the ingest and extract commands as child processes and writes to disk); turn on "Simulate preparing" in Settings for opportunities that are already committed. The rate limiters live in memory, so they reset between function instances. A function call is capped at 60 seconds (`maxDuration` in `vercel.json`).
- For anything that needs a long-running server or a writable disk, use a host that runs `yarn build` then `yarn start:web` (set `WEB_PORT` to the port it gives you).

## Project layout

```
src/
├── nofo/                 The grant features
│   ├── simpler/          Simpler.Grants.gov client (native fetch)
│   ├── acquire/, ingest/ Download, file-type detection, PDF/HTML/Word parsing, coverage
│   ├── extraction/       Requirements extraction and verification
│   ├── discovery/        Find grants: profile, filters, ranking, reply
│   ├── assessment/       Assess: facts, checks, questions, stages, replies
│   ├── prepare/          The web "prepare" job manager
│   ├── service.ts        assessTurn, the Assess turn
│   └── reply-check.ts    Checks on model-written text
├── web/                  Express server, routes (/api/nofo, /docs) and front-end tests
├── clients/              The Anthropic client
└── config/, types/
public/                   The front end (plain HTML, CSS and JavaScript, no framework)
data/opportunities/       Prepared opportunity packages (git-ignored cache; five committed on purpose)
data/fixtures/            Small stable test fixtures
docs/                     Documentation
```

## Development

```bash
yarn build            # TypeScript build
yarn tsc --noEmit -p . # type-check only
yarn test             # Vitest (watch mode); yarn test:run runs once
yarn format
```

Tests use local fixtures with injected `fetch` and mocked model calls; they never touch the network. The conventions for contributors (and for Claude Code) are in [the development instructions](CLAUDE.md).

## Documentation

The documents are in [`docs/`](docs/). The app serves them, with this README and the development instructions, as one list at `/docs`:

- **[Where the AI model is used in GrantFlow and how code checks it](docs/NOFO_AI_USAGE.md)**: every model step, what it is asked to do and what code verifies
- **[Learn how GrantFlow works](public/learn/index.html)** (served at `/learn/`): illustrated lessons with annotated real code, for developers new to APIs, language models and streaming
- **[Fact sheets for the prepared funding opportunities](docs/NOFO_FACT_SHEETS.md)** and **[sample project descriptions for testing](docs/NOFO_TEST_PROJECTS.md)**
- **[Design, risks and change log](docs/NOFO_MVP_PLAN.md)**: the architecture plan and a record of every change (it is a historical record and still mentions documents and features, such as the demo windows and the MCP server, that are not in this project)
- **[Development instructions](CLAUDE.md)**: the rules for working on the code

## Support

- **This project:** open an issue in this repository.
- **Grant programs:** contact the agency office listed in the opportunity.

## License

MIT
