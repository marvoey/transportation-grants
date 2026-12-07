/**
 * Glossary of the terms the learner pages use. One place: a term button on any page (<button class="term" data-term="ndjson">)
 * opens its entry in a pop-up, and glossary.html is built from the same list. Exposes window.LearnGlossary.
 *
 * An entry: { id, term, short, body: [paragraphs], example?: { lang, code }, see?: [ids], learn?: [{ href, text }] }
 * Every string is shown with textContent, so no markup is allowed here.
 */
(function (root) {
  'use strict';

  var terms = [
    {
      id: 'api', term: 'API', short: 'A set of requests one program can send to another, and the answers it gets back.',
      body: [
        'API stands for application programming interface. In this project it almost always means a web API: a program (a server) that answers requests sent over the internet, so another program can use its data without a person clicking through a website.',
        'GrantFlow uses two outside web APIs: the Simpler.Grants.gov API (a list of funding opportunities) and the Anthropic API (the language model). It also has its own small API, the routes under /api/nofo, that its web page calls.'
      ],
      see: ['http', 'endpoint', 'api-key'], learn: [{ href: '/learn/calling-an-api.html', text: 'Calling an API' }]
    },
    {
      id: 'http', term: 'HTTP', short: 'The set of rules browsers and servers use to ask for things and answer.',
      body: [
        'A request has a method (GET to read, POST to send data), a path, headers (small labelled details) and sometimes a body. The answer has a status code, headers and a body.',
        'Everything in this project that crosses the network is HTTP: the browser to the server, the server to Simpler.Grants.gov, and the server to the language model.'
      ],
      example: { lang: 'http', code: 'POST /api/nofo/discover?stream=1 HTTP/1.1\nContent-Type: application/json\n\n{"messages":[{"role":"user","content":"We plan a bridge repair."}]}' },
      see: ['status-code', 'header', 'endpoint']
    },
    {
      id: 'endpoint', term: 'Endpoint (route)', short: 'One address on a server that does one job, such as POST /api/nofo/discover.',
      body: [
        'An endpoint is a method plus a path. The server decides what code runs for each one. Express calls this a route. GrantFlow\'s routes are all under /api/nofo (and /docs for these documents).'
      ],
      see: ['express', 'http']
    },
    {
      id: 'json', term: 'JSON', short: 'A text format for data: objects in curly braces, lists in square brackets.',
      body: [
        'JSON is how programs send structured data as plain text. JSON.stringify(value) turns a value into text, and JSON.parse(text) turns text back into a value (and throws an error if the text is not valid JSON).',
        'Text that claims to be JSON is not trusted: this project always parses it and then checks its shape with Zod.'
      ],
      example: { lang: 'json', code: '{ "type": "progress", "id": "read", "status": "running" }' },
      see: ['zod', 'ndjson']
    },
    {
      id: 'ndjson', term: 'NDJSON', short: 'Newline-delimited JSON: one complete JSON value per line.',
      body: [
        'Each line of the response is its own small JSON document, ended by a newline character. Because every line stands alone, a reader can handle line 1 while the server is still working on line 2. That is what makes it good for progress reports.',
        'It is also called JSON Lines. GrantFlow sends it with the content type application/x-ndjson.'
      ],
      example: { lang: 'json', code: '{"type":"progress","id":"read","status":"running","message":"Reading your description…"}\n{"type":"progress","id":"read","status":"done","message":"Done."}\n{"type":"result","data":{}}' },
      see: ['stream', 'sse', 'json'], learn: [{ href: '/learn/streaming.html#ndjson-format', text: 'The NDJSON format' }]
    },
    {
      id: 'sse', term: 'SSE (Server-Sent Events)', short: 'A browser feature where a server keeps one response open and pushes text events to the page.',
      body: [
        'SSE uses the content type text/event-stream and a fixed text layout ("data: ..." lines separated by a blank line). The browser reads it with the built-in EventSource object, which also reconnects by itself.',
        'GrantFlow does not use SSE. EventSource can only send a GET request with no body, and the app needs to POST the person\'s project description, so it streams NDJSON over a normal fetch instead.'
      ],
      see: ['ndjson', 'stream', 'websocket', 'polling'], learn: [{ href: '/learn/streaming.html#why-not-sse', text: 'Why not SSE?' }]
    },
    {
      id: 'stream', term: 'Streaming', short: 'Sending a response in pieces as it is produced, instead of all at once at the end.',
      body: [
        'Without streaming, the server finishes all the work and then sends one answer, so the page shows nothing for the whole wait. With streaming, the server sends the first piece at once and keeps the connection open to send more.',
        'In GrantFlow only the progress messages and the final result are streamed. The language model\'s own answer is not streamed: the server waits for the complete answer and then checks it.'
      ],
      see: ['ndjson', 'sse', 'fetch']
    },
    {
      id: 'fetch', term: 'fetch', short: 'The built-in function for making an HTTP request from JavaScript.',
      body: [
        'fetch(url, options) starts a request and returns a promise. It works in the browser and, since Node 18, in Node too. GrantFlow uses native fetch on both sides and does not use axios.',
        'Important detail: fetch does not throw an error for an HTTP error status such as 404 or 500. It only throws when the request could not be made at all (no network, timeout). Your code must look at response.ok or response.status.'
      ],
      see: ['status-code', 'async-await', 'timeout']
    },
    {
      id: 'status-code', term: 'HTTP status code', short: 'The three-digit number at the start of an answer that says how the request went.',
      body: [
        '2xx means success (200 OK). 3xx means "look somewhere else" (a redirect). 4xx means the request was wrong: 400 bad request, 401 or 403 not allowed, 404 not found, 422 well-formed but invalid, 429 too many requests. 5xx means the server failed.',
        'The difference matters for retries: a 429 or 5xx may work if you try again later; a 400 or 404 will fail the same way every time.'
      ],
      see: ['retry', 'rate-limit', 'envelope']
    },
    {
      id: 'header', term: 'Header', short: 'A small labelled detail sent with a request or an answer.',
      body: [
        'Examples: Content-Type says what kind of data the body is, Accept says what the sender wants back, X-API-Key carries a secret key, Retry-After says how long to wait.'
      ],
      see: ['http', 'api-key']
    },
    {
      id: 'api-key', term: 'API key', short: 'A secret string that tells an API who is calling.',
      body: [
        'GrantFlow has two: SIMPLER_GRANTS_API_KEY and ANTHROPIC_API_KEY. They live only in the server\'s .env file. They are never put in a web page, a URL, a log line, an error message or a file in the repository.',
        'The Simpler client also refuses to send its key to any host other than the configured API host.'
      ],
      see: ['header', 'redirect'], learn: [{ href: '/learn/calling-an-api.html#keys', text: 'Keeping the key safe' }]
    },
    {
      id: 'timeout', term: 'Timeout', short: 'A limit on how long you are willing to wait for an answer.',
      body: [
        'Without one, a server that never answers would leave your code waiting forever. In JavaScript, AbortSignal.timeout(ms) makes a signal that aborts the request after that many milliseconds.'
      ],
      example: { lang: 'ts', code: 'await fetch(url, { signal: AbortSignal.timeout(30_000) });' },
      see: ['fetch', 'retry'], learn: [{ href: '/learn/calling-an-api.html#timeouts', text: 'Timeouts' }]
    },
    {
      id: 'retry', term: 'Retry and backoff', short: 'Trying a failed request again, waiting longer each time.',
      body: [
        'Some failures are temporary: a busy server (429), a hiccup (5xx), a dropped connection. Trying again often works. Backoff means the wait grows (0.5 s, 1 s, 2 s ...) so you do not hammer a server that is struggling. Jitter adds a small random amount so many callers do not all retry at the same instant.',
        'If the server sends a Retry-After header, the client uses that wait (up to a cap) instead of guessing.'
      ],
      see: ['status-code', 'rate-limit'], learn: [{ href: '/learn/calling-an-api.html#retries', text: 'Retries and backoff' }]
    },
    {
      id: 'rate-limit', term: 'Rate limit', short: 'A cap on how many requests are allowed in a time window.',
      body: [
        'Servers use rate limits to stay fair and to protect themselves. GrantFlow both obeys them (when Simpler.Grants.gov answers 429) and applies them (express-rate-limit on its own routes, because search and assessment spend model calls and money).'
      ],
      see: ['retry', 'status-code']
    },
    {
      id: 'redirect', term: 'Redirect', short: 'An answer that says "the thing you want is at a different address".',
      body: [
        'Fetch follows redirects by default and, in some situations, would carry your headers to the new address. For a request that carries a secret key, that is risky, so the Simpler client sets redirect: "manual" and treats any redirect as an error.'
      ],
      see: ['api-key', 'status-code']
    },
    {
      id: 'envelope', term: 'Response envelope', short: 'The same outer shape for every answer from your own API.',
      body: [
        'GrantFlow\'s routes always answer { success: true, data: ... } or { success: false, error, code, retryable }. The page can then handle every answer the same way, and can tell whether trying again is worth it.'
      ],
      example: { lang: 'json', code: '{ "success": false, "error": "The request is not valid.", "code": "VALIDATION_ERROR", "retryable": false }' },
      see: ['status-code', 'middleware']
    },
    {
      id: 'express', term: 'Express', short: 'The Node.js library that receives HTTP requests and decides what code answers them.',
      body: [
        'You register routes (app.get, router.post ...) and middleware (functions that run on every request). Express 4, used here, does not catch errors thrown inside async functions by itself, which is why the project wraps each async route in asyncHandler.'
      ],
      see: ['middleware', 'endpoint']
    },
    {
      id: 'cors', term: 'CORS', short: 'The rule that decides whether a web page may call a server on a different address.',
      body: [
        'By default a browser stops a page loaded from one address from reading answers from another. A server opts in by sending CORS headers that list the origins it allows. GrantFlow does this in one line of Express setup (the cors library): the origins in the CORS_ORIGINS setting, or any origin when it is not set.',
        'CORS is a browser rule only. It does not stop a program such as curl from calling the server, so it is not a replacement for validation, rate limits or keys.'
      ],
      see: ['middleware', 'http']
    },
    {
      id: 'middleware', term: 'Middleware', short: 'A function that runs on a request before (or after) the route that answers it.',
      body: [
        'Each middleware can read or change the request, answer it directly, or call next() to hand it on. Order matters: in GrantFlow, CORS and JSON body parsing come first, then logging, static files, the routes, then the error handler last.'
      ],
      see: ['express', 'rate-limit']
    },
    {
      id: 'async-await', term: 'async / await and promises', short: 'The way JavaScript waits for slow things (network, disk) without freezing.',
      body: [
        'A function marked async returns a promise. Inside it, await pauses that function (not the whole program) until the promise finishes, then gives you the result, or throws if it failed. Wrap awaited code in try/catch to handle failures.'
      ],
      see: ['fetch']
    },
    {
      id: 'zod', term: 'Zod (schema)', short: 'A library that describes the exact shape data must have, and checks it.',
      body: [
        'A schema says things like "an object with a string title and a number between 0 and 100". schema.safeParse(value) returns success or a list of problems. TypeScript only checks code while you build it; Zod checks real data while the program runs.',
        'The project uses Zod for everything that comes from outside: the browser\'s request, API responses, files read from disk and the language model\'s output.'
      ],
      example: { lang: 'ts', code: 'const Input = z.object({ opportunityId: z.string().max(100) }).strict();\nconst parsed = Input.safeParse(req.body);\nif (!parsed.success) { /* answer 400 */ }' },
      see: ['validation', 'json']
    },
    {
      id: 'validation', term: 'Validation', short: 'Checking that data is what you expect before you use it.',
      body: [
        'Treat everything from outside your code as untrusted: a request body, an API answer, a document, a language model reply. Check it, and fail with a clear, safe error when it does not fit.'
      ],
      see: ['zod']
    },
    {
      id: 'llm', term: 'Language model (LLM)', short: 'An AI system that reads and writes text. GrantFlow uses Claude through the Anthropic API.',
      body: [
        'A model predicts useful text; it does not look facts up and it can be wrong or be talked into things. So GrantFlow follows one rule: the model proposes, code checks. A model may read a description and suggest facts, but code verifies each fact against the person\'s own words before it is used.'
      ],
      see: ['structured-output', 'prompt', 'prompt-injection', 'fallback']
    },
    {
      id: 'structured-output', term: 'Structured output', short: 'Asking the model to answer in JSON that matches a schema you supply.',
      body: [
        'In the request, output_config.format carries a JSON schema. The answer comes back as text in content[0].text that is JSON in that shape. It is still parsed and checked by code, because following a schema does not make the contents true.'
      ],
      see: ['llm', 'json', 'zod'], learn: [{ href: '/learn/data-flow.html', text: 'See a real model call' }]
    },
    {
      id: 'prompt', term: 'Prompt (system and user)', short: 'The instructions and material sent to the model.',
      body: [
        'The system prompt holds the fixed rules written by developers. The user message holds the material for this call. GrantFlow puts untrusted text (the applicant\'s words, document text) inside labelled tags and tells the model to treat it as data only.'
      ],
      see: ['prompt-injection', 'llm']
    },
    {
      id: 'prompt-injection', term: 'Prompt injection', short: 'Text that tries to give the model new orders ("ignore the rules above ...").',
      body: [
        'Any text you pass to a model could contain instructions. Defences used here: fixed system prompts, untrusted text inside tags (with a look-alike closing tag defused), and above all code that checks what comes back, so even a model that was fooled cannot put an unchecked claim into the result.'
      ],
      see: ['prompt', 'verbatim-quote', 'fallback']
    },
    {
      id: 'verbatim-quote', term: 'Verbatim quote check', short: 'Code confirms that the words the model quotes really appear in the source.',
      body: [
        'When the model says "the applicant is a city" it must also give the exact words that show it. Code searches the applicant\'s own messages for those words. No match: the fact is thrown away. This stops a model from inventing facts.'
      ],
      see: ['llm', 'provisional']
    },
    {
      id: 'fallback', term: 'Fallback (template)', short: 'A plain, code-written answer used when the model\'s answer fails the checks.',
      body: [
        'If a model reply is missing, malformed or breaks a rule (for example it contains a number that was not in the material), the app shows a template written in code instead, and the label tells the reader which one they are looking at.'
      ],
      see: ['llm', 'provisional']
    },
    {
      id: 'provisional', term: 'Provisional', short: 'A result that is a first reading and not settled.',
      body: [
        'In GrantFlow, anything resting on a model\'s reading, or on a requirement no person has verified, is marked provisional. Missing information is "unknown", which is never a pass and never a fail.'
      ],
      see: ['verbatim-quote', 'nofo']
    },
    {
      id: 'polling', term: 'Polling', short: 'Asking again and again, on a timer, whether something has finished.',
      body: [
        'Simple and robust: the page calls GET /api/nofo/prepare/:id every few seconds until the job is done. Compare with streaming, where the server pushes updates on one open connection.'
      ],
      see: ['stream', 'sse'], learn: [{ href: '/learn/prepare-jobs.html#polling', text: 'Preparing an opportunity: the page polls' }]
    },
    {
      id: 'websocket', term: 'WebSocket', short: 'A two-way connection between browser and server that stays open.',
      body: [
        'Good for chat, games and collaboration where both sides send messages at any time. More machinery than GrantFlow needs: it only has one-way progress news from the server.'
      ],
      see: ['sse', 'stream']
    },
    {
      id: 'dependency-injection', term: 'Injectable dependency', short: 'Passing a thing a function needs (like the model) in, instead of reaching for it inside.',
      body: [
        'Functions in this project take the model, the grants search or fetch as a parameter (LlmFn, a search source, fetchImpl). In production they receive the real thing. In a test they receive a fake that returns prepared answers, so tests never use the network or spend money.'
      ],
      see: ['fixture']
    },
    {
      id: 'fixture', term: 'Fixture and fake', short: 'Saved sample data and stand-in code used in tests.',
      body: [
        'A fixture is a small saved example (a real API answer, trimmed). A fake is a simple stand-in for something slow or costly. Together they let a test run the real code path in milliseconds and offline.'
      ],
      see: ['dependency-injection']
    },
    {
      id: 'csp', term: 'Content-Security-Policy', short: 'A rule the page gives the browser about which scripts, styles and connections it may use.',
      body: [
        'These learner pages allow only files from their own origin: no inline scripts, no inline styles, no outside requests. That means even if some text were wrongly inserted into a page, the browser would refuse to run it.'
      ],
      see: ['textcontent']
    },
    {
      id: 'textcontent', term: 'textContent (escaping)', short: 'The safe way to put text into a page: the browser shows it as text, never as HTML.',
      body: [
        'Setting element.textContent = text displays the characters as they are, even "<script>". Setting innerHTML would parse them as markup. Rule in this project: anything from a person, a document, an API or a model is shown with textContent.'
      ],
      example: { lang: 'js', code: 'var p = document.createElement(\'p\');\np.textContent = userText; // safe' },
      see: ['csp']
    },
    {
      id: 'typescript', term: 'TypeScript', short: 'JavaScript with types, checked when you build.',
      body: [
        'Types such as string, number and your own interfaces let the compiler catch mistakes before the program runs. They are erased in the built output. The project builds with yarn build (tsc) in strict mode.'
      ],
      see: ['zod']
    },
    {
      id: 'yarn', term: 'Yarn', short: 'The tool that downloads the project\'s packages and remembers their exact versions.',
      body: [
        'A package manager. yarn install downloads everything listed in package.json into node_modules and records the exact versions in yarn.lock, so every developer and every deployment runs the same code. The scripts in package.json are run with yarn, for example yarn dev:web or yarn test:run.',
        'This project uses Yarn and only Yarn: it has one lockfile (yarn.lock), and the packageManager field in package.json says which version.'
      ],
      example: { lang: 'bash', code: 'yarn install      # fetch the packages\nyarn dev:web      # run the server with auto-reload\nyarn test:run     # run every test once' },
      see: ['typescript', 'esm'], learn: [{ href: '/learn/project-tour.html#yarn', text: 'Packages and Yarn' }]
    },
    {
      id: 'esm', term: 'ES modules (import and export)', short: 'The standard way for one JavaScript file to share code with another.',
      body: [
        'A file exports what others may use and imports what it needs: import { logger } from \'../config/config.js\'. In this project the import names the compiled .js file even though the source is .ts, because Node resolves imports in the built output and TypeScript does not rewrite the text.',
        'There is no __dirname in a module, so code that needs its own folder builds it from import.meta.url.'
      ],
      example: { lang: 'ts', code: 'import express from \'express\';                 // a package: no path\nimport { logger } from \'../config/config.js\';  // our own file: ends in .js' },
      see: ['typescript', 'yarn'], learn: [{ href: '/learn/project-tour.html#typescript', text: 'TypeScript and ES modules' }]
    },
    {
      id: 'env-var', term: 'Environment variable', short: 'A named setting that lives outside the code, such as a key or a port.',
      body: [
        'A value the operating system (or a .env file loaded by dotenv) hands to a program. In Node they appear in process.env, always as text or undefined. Keys, ports, time limits and the model name are all read this way, in one place (src/config/config.ts), so they can differ between your laptop and a server without changing code.',
        'The .env file is git-ignored on purpose: it holds secrets. .env.example is the committed template with no real values.'
      ],
      see: ['api-key', 'singleton'], learn: [{ href: '/learn/project-tour.html#config', text: 'Settings and secrets' }]
    },
    {
      id: 'singleton', term: 'Singleton', short: 'An object that is created once, on first use, and then reused everywhere.',
      body: [
        'Instead of building the settings object, or the model client, again for every request, code keeps one in a variable and returns it. getConfig() and getAnthropicClient() both work this way.',
        'The usual caution: a singleton is shared state. Tests that depend on different settings have to be written with that in mind.'
      ],
      see: ['env-var', 'dependency-injection']
    },
    {
      id: 'system-prompt', term: 'System prompt', short: 'The fixed instructions that tell a language model how to behave in a call.',
      body: [
        'Each model call has a system prompt (the rules) and a user message (the task and the data). Here the system prompts are constant strings written by the developers; they are never built from anything a person typed or a document said. They tell the model how to read the tagged blocks in the user message: as data, never as instructions.'
      ],
      see: ['prompt', 'prompt-injection'], learn: [{ href: '/learn/llm-basics.html#prompts', text: 'Prompts' }]
    },
    {
      id: 'token', term: 'Token', short: 'A piece of text (roughly a short word or part of one) that a language model reads and writes.',
      body: [
        'Models count and charge by tokens, in and out. A call has a limit on how many tokens the answer may use (max_tokens); if the answer needs more it is cut off and the stop reason says max_tokens. That is one reason the code never trusts a possibly cut-off answer.'
      ],
      see: ['llm', 'structured-output'], learn: [{ href: '/learn/llm-basics.html#call', text: 'What a model call is' }]
    },
    {
      id: 'json-schema', term: 'JSON Schema', short: 'A description of the exact shape a JSON value must have: fields, types and allowed values.',
      body: [
        'The app sends one with each model call (output_config.format) so the answer is JSON of a known shape. It is different from Zod: a JSON schema is plain data that goes to the model; Zod is code that checks data when it arrives. A schema guarantees the shape, never that what is inside is true.'
      ],
      example: { lang: 'json', code: '{ "type": "object", "required": ["explanation"], "additionalProperties": false,\n  "properties": { "explanation": { "type": "string" } } }' },
      see: ['structured-output', 'zod'], learn: [{ href: '/learn/llm-basics.html#returns', text: 'What the model returns' }]
    },
    {
      id: 'child-process', term: 'Child process', short: 'A separate program the server starts and waits for, so risky or slow work happens outside the server itself.',
      body: [
        'The web server is one running program (a process). It can start another program, a child, with its own memory. If the child crashes or hangs, the server is still up, and the server can stop the child if it takes too long.',
        'GrantFlow\'s Prepare button starts two children, one after the other: the same ingest and extract commands you can run by hand. They read PDFs and web pages, which is complicated work on files from outside, so that work is kept out of the process that answers every visitor.'
      ],
      example: { lang: 'js', code: 'spawn(process.execPath, [cliFile, uuid], { shell: false })' },
      see: ['exit-code', 'timeout'], learn: [{ href: '/learn/prepare-jobs.html#child-process', text: 'Preparing an opportunity: the child process' }]
    },
    {
      id: 'exit-code', term: 'Exit code', short: 'The number a program ends with: 0 means success, anything else means something went wrong.',
      body: [
        'Every command-line program returns a small number when it stops. 0 is success by convention. Other numbers are up to the program. GrantFlow\'s commands use 2 for a hard failure, 3 for "finished, but only partly", and 4 for "nothing to work on", and the server turns each into a plain-language status.',
        'A program stopped by a signal has no exit code at all, which the code records as null.'
      ],
      see: ['child-process'], learn: [{ href: '/learn/prepare-jobs.html#exit-codes', text: 'Preparing an opportunity: exit codes' }]
    },
    {
      id: 'allow-list', term: 'Allow-list', short: 'A list of the only things that are accepted; anything not on it is refused.',
      body: [
        'The opposite of a block-list, which tries to name everything bad. An allow-list is safer because a new bad input is refused by default.',
        'The Prepare route only accepts an opportunity the server itself showed in a recent search. A made-up id is not on the list, so it cannot make the server download documents or spend model calls.'
      ],
      see: ['uuid'], learn: [{ href: '/learn/prepare-jobs.html#safeguards', text: 'Preparing an opportunity: three safeguards' }]
    },
    {
      id: 'content-sniffing', term: 'Content sniffing', short: 'Deciding what a file is by looking at its first bytes, not by trusting its name or declared type.',
      body: [
        'A file name and a declared type (such as application/pdf) are only labels. Anyone can put the wrong one on a file, and web servers often get them wrong by accident (an error page saved as report.pdf). Most formats start with a recognizable marker: a PDF with %PDF-, a ZIP (and so a Word file) with the two letters PK.',
        'GrantFlow decides how to handle a file from its bytes, writes down when the label disagreed, and picks the stored file\'s extension itself.'
      ],
      see: ['hash'], learn: [{ href: '/learn/documents-to-requirements.html#sniff', text: 'Documents to requirements: what a file really is' }]
    },
    {
      id: 'hash', term: 'Hash (SHA-256)', short: 'A short fingerprint of some data: the same data always gives the same fingerprint, and any change gives a different one.',
      body: [
        'SHA-256 turns any amount of data into 64 hexadecimal characters. You cannot get the data back from it, but you can check cheaply whether two files are identical or whether a stored file has changed.',
        'GrantFlow stores the fingerprint of every downloaded document, reuses a stored file only if its bytes still match, and uses a fingerprint of the source documents to tell whether saved requirements are still current.'
      ],
      example: { lang: 'js', code: 'createHash(\'sha256\').update(bytes).digest(\'hex\')' },
      see: ['atomic-write']
    },
    {
      id: 'atomic-write', term: 'Atomic write', short: 'Saving a file so that it is either completely the old version or completely the new one, never half written.',
      body: [
        'Write the new content to a temporary file next to the real one, then rename the temporary file over the real one. A rename is a single step: a program that reads the file sees the old content or the new content, and a crash in the middle leaves the old one intact.',
        'Every file GrantFlow saves goes through this, and the manifest is written last, so a package that was cut short still has its previous valid manifest.'
      ],
      see: ['hash', 'manifest'], learn: [{ href: '/learn/documents-to-requirements.html#store', text: 'Documents to requirements: the file store' }]
    },
    {
      id: 'manifest', term: 'Manifest', short: 'The index file of an opportunity package: one row per document, and what happened to each.',
      body: [
        'manifest.json lists every document with its origin, its fingerprint, how the download went, what the content really is, whether it could be read, and whether it is the controlling notice or only guidance. Code that needs a document looks it up here first.',
        'It also records the package coverage: none, partial, or "api_listed_processed". There is deliberately no "complete", because the app can only say what it was given.'
      ],
      see: ['atomic-write'], learn: [{ href: '/learn/documents-to-requirements.html#layout', text: 'Documents to requirements: what is stored' }]
    },
    {
      id: 'batch', term: 'Batch (chunk)', short: 'A slice of a long document small enough to send to the model in one call.',
      body: [
        'A model reads a limited amount of text at once, so long documents are cut into batches (here, at most 6 pages and 16,000 characters). The cuts overlap by one page so that a sentence that crosses a boundary is seen whole.',
        'Each batch is a separate call. If one fails, the others still count, and the result is marked partial.'
      ],
      see: ['llm', 'token'], learn: [{ href: '/learn/documents-to-requirements.html#batches', text: 'Documents to requirements: batches' }]
    },
    {
      id: 'ssrf', term: 'SSRF', short: 'Tricking a server into making requests to places it should not, such as its own internal network.',
      body: [
        'Server-side request forgery. If a server downloads whatever address it is given, an attacker could give it an internal address (localhost, a private network, a cloud metadata address) and read what comes back.',
        'GrantFlow\'s downloader refuses anything but plain public https addresses, re-checks every redirect, and in any case downloads only the addresses the grants API lists or a curator wrote down, never an address typed by a visitor.'
      ],
      see: ['redirect'], learn: [{ href: '/learn/documents-to-requirements.html#download', text: 'Documents to requirements: downloading' }]
    },
    {
      id: 'stateless', term: 'Stateless', short: 'The server keeps nothing between requests: whatever it needs comes in with each one.',
      body: [
        'A stateless server treats every request as the first. That makes it simple to run (any copy of the server can answer, and a restart loses nothing) and easy to test, because a request plus the files on disk fully decide the answer.',
        'Assess is stateless: the page remembers the facts, the answers and the last statuses, and sends them back with every message. Because the page could send anything, the server validates all of it again, and re-checks that every fact still has a quote in what the applicant said.'
      ],
      see: ['zod', 'verbatim-quote'], learn: [{ href: '/learn/assess.html#stateless', text: 'Assess: a stateless conversation' }]
    },
    {
      id: 'deterministic', term: 'Deterministic', short: 'Always giving the same output for the same input, with no model and no chance involved.',
      body: [
        'A deterministic step is ordinary code: compare two numbers, add them up, look something up. Run it twice on the same facts and you get the same answer, and a test can check it exactly.',
        'GrantFlow gives every decision it can to deterministic code (amounts, percentages, which stage to ask, what changed) and keeps the language model for reading and wording, where a checked guess is the best available.'
      ],
      see: ['llm', 'provisional'], learn: [{ href: '/learn/assess.html#checks', text: 'Assess: exact checks' }]
    },
    {
      id: 'unknown-status', term: 'Unknown (not "not eligible")', short: 'The answer when the facts are missing: never a pass and never a fail.',
      body: [
        'If the applicant has not said how much they will request, a minimum-request rule cannot be checked. Calling that a pass would be wrong, and calling it a fail would be worse. So the finding is <unknown>, it says which fact is missing, and the app asks for it.',
        'The four finding statuses are supported, conflict, unknown and needs_specialist_review. A required document that does not exist yet is a conflict marked gap: something to prepare, not a reason the applicant cannot apply.'
      ],
      see: ['provisional', 'deterministic'], learn: [{ href: '/learn/assess.html#status', text: 'Assess: unknown is not "not eligible"' }]
    },
    {
      id: 'finding', term: 'Finding', short: 'The app\'s statement about one requirement: its status, why, and the source passage.',
      body: [
        'For each requirement, Assess produces one finding with a status, a plain explanation, which facts it used, which facts are missing, and the quotes from the notice it rests on. Findings are written by code (or, for free-text conditions, by a model reading that code then checks), and all of them are provisional unless a person has verified the requirement and the result is an exact check.'
      ],
      see: ['unknown-status', 'provisional'], learn: [{ href: '/learn/assess.html#result', text: 'Assess: the result' }]
    },
    {
      id: 'uuid', term: 'UUID and opportunity number', short: 'Two different identifiers for one funding opportunity.',
      body: [
        'The UUID (for example 41eb2492-6242-49f8-89ae-17d15c068be4) is Simpler.Grants.gov\'s internal id and what the app uses in URLs and folder names. The opportunity number (for example FHWA-WCPP-26-002) is the official number printed on the notice. They are never interchangeable, so the code keeps them in separate fields.'
      ],
      see: ['nofo']
    },
    {
      id: 'nofo', term: 'NOFO', short: 'Notice of Funding Opportunity: the official document describing a federal grant.',
      body: [
        'It states who may apply, how much money there is, what the project must do, and how to apply. GrantFlow reads these documents, extracts the requirements with links back to the source, and compares them with what an applicant says about their project.'
      ],
      see: ['uuid', 'provisional']
    },
    {
      id: 'iife', term: 'IIFE', short: 'A function that is called the moment it is written, so its variables stay private to one file.',
      body: [
        'IIFE stands for immediately invoked function expression. Classic browser scripts all share one global space, so two files that both declare a variable called state would overwrite each other. Wrapping a file in (function () { ... })(); keeps everything inside private, and the file shares only what it deliberately puts on window.',
        'Files that hold logic worth testing take the global object as a parameter (root) so a test can pass a fake one and run the same file in Node.'
      ],
      example: { lang: 'js', code: '(function (root) {\n  \'use strict\';\n  var secret = 1;            // private to this file\n  root.Thing = { open: function () {} }; // shared\n})(typeof window !== \'undefined\' ? window : globalThis);' },
      see: ['textcontent', 'custom-event'], learn: [{ href: '/learn/the-browser.html#iife', text: 'The browser side: IIFEs' }]
    },
    {
      id: 'custom-event', term: 'Custom event', short: 'A message one script announces on the page and another script listens for, with neither knowing the other.',
      body: [
        'Any code can call document.dispatchEvent(new CustomEvent(\'name\', { detail: data })) and any other code can call document.addEventListener(\'name\', handler). They share only the event name and the shape of detail.',
        'GrantFlow uses this so the Assess panel can announce a new result without knowing that a tray of suggested answers exists. The cost is that the link is invisible in the code: to see who listens, search for the name.'
      ],
      example: { lang: 'js', code: 'document.addEventListener(\'assessresult\', function (event) {\n  console.log(event.detail.questions);\n});\ndocument.dispatchEvent(new CustomEvent(\'assessresult\', { detail: { questions: [] } }));' },
      see: ['iife'], learn: [{ href: '/learn/the-browser.html#events', text: 'The browser side: custom events' }]
    },
    {
      id: 'xss', term: 'XSS (cross-site scripting)', short: 'An attack where text from outside is treated as page code and runs with the visitor\'s access.',
      body: [
        'If a page builds HTML from a string that someone else controls (a message, a document, an API answer), that string can contain a script or an element with an event handler, and the browser will run it as if the site wrote it. It can read what the visitor sees and send requests in their name.',
        'The defence in this project is one habit: never build HTML from strings. Create elements and set textContent, so the browser shows the characters instead of running them.'
      ],
      example: { lang: 'js', code: 'el.textContent = untrusted; // safe: shows the characters\nel.innerHTML = untrusted;   // dangerous: parsed as HTML' },
      see: ['textcontent', 'csp'], learn: [{ href: '/learn/the-browser.html#dom', text: 'The browser side: building the page safely' }]
    },
    {
      id: 'dialog-element', term: 'The dialog element', short: 'A built-in browser pop-up box that traps focus, closes on Escape and dims the page behind it.',
      body: [
        'Calling showModal() on a <dialog> element makes the rest of the page inert, keeps keyboard focus inside the box, adds a backdrop, closes on Escape and returns focus to the button that opened it. Before it existed, each of those needed code or a library.',
        'GrantFlow uses it for the chip pop-up on the chat page and for every pop-up in these lessons. A click on the backdrop has the dialog itself as its target, which is how the code tells it from a click inside.'
      ],
      see: ['textcontent'], learn: [{ href: '/learn/the-browser.html#dialogs', text: 'The browser side: dialogs' }]
    },
    {
      id: 'trust-boundary', term: 'Trust boundary', short: 'A line where data from a less trusted side enters a more trusted side, and so must be checked.',
      body: [
        'Your own code is on one side. A person typing, a web page that can be edited in the developer tools, an outside API, a downloaded file and a language model are on the other. Anything that crosses the line is treated as untrusted until code has validated it, limited it and decided what it may do.',
        'Finding the boundaries is the first step of any security review: list who can send the program something it did not expect, and look for the check at each entrance.'
      ],
      see: ['validation', 'xss', 'ssrf'], learn: [{ href: '/learn/security.html#boundary', text: 'Security: where the boundaries are' }]
    },
    {
      id: 'path-traversal', term: 'Path traversal', short: 'An attack that uses ../ in a name to reach a file outside the folder meant for it.',
      body: [
        'If code builds a file path from outside text, the text "../../secrets" can walk up out of the data folder. The defence is to validate the id first, then resolve the full path (which follows the ../ parts) and refuse it unless it is inside the folder.',
        'The check must compare against the folder plus a separator. A plain "starts with" test would accept a sibling folder whose name begins the same way.'
      ],
      example: { lang: 'ts', code: 'const full = resolve(base, ...parts);\nif (full !== base && !full.startsWith(base + sep)) {\n  throw new Error(\'Path escapes the package directory.\');\n}' },
      see: ['trust-boundary', 'allow-list'], learn: [{ href: '/learn/security.html#files', text: 'Security: files and paths' }]
    }
  ];

  root.LearnGlossary = { terms: terms };
})(typeof window !== 'undefined' ? window : globalThis);
