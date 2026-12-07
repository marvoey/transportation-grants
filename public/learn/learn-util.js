/**
 * Pure helpers for the learner pages (no DOM, no network), so they can be unit-tested. Exposes window.LearnUtil.
 *
 *   LearnUtil.parseMarkers(text)             split a code block into lines and the note numbers marked at line ends
 *   LearnUtil.splitHighlightedLines(html)    cut highlight.js output into one balanced HTML string per line
 *   LearnUtil.parseSourceSpec(spec)          "src/nofo/llm.ts:63-90" -> { path, start, end }
 *   LearnUtil.checkSnippet(lines, file, rng) does a quoted snippet still appear, in order, in the real file?
 *
 * A note marker is a number at the end of a line, after an optional comment sign:  `const a = 1; // @1`,
 * `echo hi # @2`, or a bare ` @3` (for JSON, which has no comments). The marker is removed before the code is
 * highlighted or compared with the source, so it is never part of the code that is shown or checked.
 */
(function (root) {
  'use strict';

  var MARKER = /(?:[ \t]*(?:\/\/|#))?[ \t]+@(\d{1,2})[ \t]*$/;

  /** { lines: [{ text, note }], notes: [numbers in order of appearance] }. Leading and trailing blank lines are dropped. */
  function parseMarkers(text) {
    var raw = String(text).replace(/\r\n?/g, '\n').split('\n');
    while (raw.length && raw[0].trim() === '') raw.shift();
    while (raw.length && raw[raw.length - 1].trim() === '') raw.pop();
    var lines = [];
    var notes = [];
    raw.forEach(function (line) {
      var match = MARKER.exec(line);
      var note = null;
      if (match) {
        note = Number(match[1]);
        line = line.slice(0, match.index);
        notes.push(note);
      }
      lines.push({ text: line.replace(/\s+$/, ''), note: note });
    });
    return { lines: lines, notes: notes };
  }

  /**
   * highlight.js writes <span class="hljs-..."> ... </span>, and a token such as a block comment or a template string can
   * run over several lines. Returns one string per line; a span still open at the end of a line is closed there and
   * opened again at the start of the next, so every string is balanced HTML. Text outside tags is already escaped by
   * highlight.js (< > & are entities), so the only tags in the input are span and /span.
   */
  function splitHighlightedLines(html) {
    var parts = String(html).split(/(<span[^>]*>|<\/span>|\n)/);
    var lines = [];
    var current = '';
    var open = [];
    parts.forEach(function (part) {
      if (part === '\n') {
        for (var i = 0; i < open.length; i++) current += '</span>';
        lines.push(current);
        current = open.join('');
      } else if (part.indexOf('<span') === 0) {
        open.push(part);
        current += part;
      } else if (part === '</span>') {
        open.pop();
        current += part;
      } else {
        current += part;
      }
    });
    lines.push(current);
    return lines;
  }

  /** "path/to/file.ts", "path/to/file.ts:63" or "path/to/file.ts:63-90". Null when the text is not a safe relative path. */
  function parseSourceSpec(spec) {
    var match = /^([A-Za-z0-9_][A-Za-z0-9_./-]*)(?::(\d{1,6})(?:-(\d{1,6}))?)?$/.exec(String(spec || '').trim());
    if (!match) return null;
    if (match[1].split('/').indexOf('..') !== -1) return null;
    var start = match[2] ? Number(match[2]) : null;
    var end = match[3] ? Number(match[3]) : start;
    if (start !== null && end < start) return null;
    return { path: match[1], start: start, end: end };
  }

  function isElision(line) {
    var t = line.trim();
    return t === '...' || t === '// ...' || t === '# ...' || t === '/* ... */';
  }

  /**
   * Checks that a quoted snippet is real. Each snippet line must equal (ignoring indentation and trailing spaces) a line
   * of the file, in order, with only blank lines skipped, except where the snippet has an elision line ("..." or
   * "// ..."), which allows any gap. If a range is given, the whole match must lie inside it, so the line numbers printed
   * under a snippet are checked too.
   * Returns { ok: true, first, last } (1-based file lines) or { ok: false, reason }.
   */
  function checkSnippet(snippetLines, fileLines, range) {
    var want = snippetLines.map(function (l) { return String(l).trim(); }).filter(function (l) { return l !== ''; });
    if (!want.length) return { ok: false, reason: 'the snippet is empty' };
    var lo = range && range.start ? range.start : 1;
    var hi = range && range.end ? range.end : fileLines.length;
    var have = [];
    fileLines.forEach(function (line, i) {
      var t = String(line).trim();
      var n = i + 1;
      if (t !== '' && n >= lo && n <= hi) have.push({ t: t, n: n });
    });
    var bestMatched = -1;
    var bestMissing = want[0];
    for (var s = 0; s < have.length; s++) {
      var pos = s;
      var gap = false;
      var first = null;
      var last = null;
      var matched = 0;
      var ok = true;
      for (var w = 0; w < want.length; w++) {
        if (isElision(want[w])) { gap = true; continue; }
        if (gap) {
          var found = -1;
          for (var k = pos; k < have.length; k++) { if (have[k].t === want[w]) { found = k; break; } }
          if (found < 0) { ok = false; }
          else { pos = found; gap = false; }
        } else if (pos >= have.length || have[pos].t !== want[w]) {
          ok = false;
        }
        if (!ok) {
          if (matched > bestMatched) { bestMatched = matched; bestMissing = want[w]; }
          break;
        }
        if (first === null) first = have[pos].n;
        last = have[pos].n;
        matched++;
        pos++;
      }
      if (ok) return { ok: true, first: first, last: last };
    }
    return { ok: false, reason: 'not found in order in the real file; stopped at: ' + bestMissing };
  }

  /** A highlight.js class list is only letters, digits, hyphens, underscores and spaces; anything else is dropped. */
  function safeClass(value) {
    return /^[A-Za-z0-9_ -]{1,80}$/.test(String(value || '')) ? String(value) : '';
  }

  var LABELS = { ts: 'TypeScript', typescript: 'TypeScript', js: 'JavaScript', javascript: 'JavaScript', json: 'JSON', bash: 'Shell', shell: 'Shell', html: 'HTML', css: 'CSS', http: 'HTTP', text: 'Plain text' };
  var HLJS = { ts: 'typescript', typescript: 'typescript', js: 'javascript', javascript: 'javascript', json: 'json', bash: 'bash', shell: 'bash', html: 'xml', css: 'css', http: 'plaintext', text: 'plaintext' };

  /** The name shown above a snippet, and the highlight.js language to use for it (null when the language is not known). */
  function languageLabel(lang) { return LABELS[lang] || null; }
  function highlightLanguage(lang) { return HLJS[lang] || null; }

  root.LearnUtil = {
    parseMarkers: parseMarkers,
    splitHighlightedLines: splitHighlightedLines,
    parseSourceSpec: parseSourceSpec,
    checkSnippet: checkSnippet,
    safeClass: safeClass,
    languageLabel: languageLabel,
    highlightLanguage: highlightLanguage
  };
})(typeof window !== 'undefined' ? window : globalThis);
