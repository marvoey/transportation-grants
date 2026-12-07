/**
 * The learner pages (/learn/). One script that does everything a page needs, so the pages themselves are just content:
 *
 *   chrome        the header, the sidebar (with an "on this page" list) and the previous/next buttons, from LearnPages
 *   term pop-ups  <button class="term" data-term="ndjson">     opens its glossary entry
 *   data pop-ups  <button class="hop" data-hop="find-request">  opens the data that goes in and out of a step
 *                 <button class="shape" data-shape="profile-shape"> opens the shape of a structure
 *   code blocks   <pre class="code" data-lang="ts" data-source="src/x.ts:10-20"> becomes a highlighted block; a line that
 *                 ends in "// @1" gets a numbered button that opens the Nth <li> of the <ol class="code-notes"> after it
 *   glossary      <div id="glossaryRoot"> is filled with every term
 *
 * Needs, loaded before it: learn-util.js, learn-pages.js, glossary-data.js, learn-shapes.js, and highlight.js (optional:
 * without it code is shown without colours). Pop-ups are one native <dialog> opened with showModal(), as in
 * /js/chip-modal.js: the browser traps focus, closes on Escape and returns focus to the button. Every string from the data
 * files is set with textContent; highlighted code is rebuilt node by node (only span elements with safe class names).
 */
(function () {
  'use strict';

  var U = window.LearnUtil;
  var pagesInfo = window.LearnPages || { pages: [], soon: [] };
  var glossary = (window.LearnGlossary && window.LearnGlossary.terms) || [];
  var shapes = (window.LearnShapes && window.LearnShapes.entries) || {};
  var currentId = document.body.getAttribute('data-page') || '';

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function button(label, className, onClick) {
    var b = el('button', className, label);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function termById(id) {
    for (var i = 0; i < glossary.length; i++) if (glossary[i].id === id) return glossary[i];
    return null;
  }

  // ------------------------------------------------------------------ code blocks

  /** Highlights plain code and returns one HTML string per line, or null when it cannot (then the text is shown plain). */
  function highlightLines(plain, lang, lineCount) {
    var hljs = window.hljs;
    var name = U.highlightLanguage(lang);
    if (!hljs || !name || name === 'plaintext') return null;
    try {
      var out = hljs.highlight(plain, { language: name, ignoreIllegals: true });
      var lines = U.splitHighlightedLines(out.value);
      return lines.length === lineCount ? lines : null;
    } catch (e) {
      return null;
    }
  }

  /** Copies highlighted markup into the page node by node, keeping only text and span elements with safe class names. */
  function appendHighlighted(parent, html) {
    var doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
    (function copy(from, to) {
      for (var i = 0; i < from.childNodes.length; i++) {
        var child = from.childNodes[i];
        if (child.nodeType === 3) {
          to.appendChild(document.createTextNode(child.nodeValue));
        } else if (child.nodeType === 1 && child.tagName === 'SPAN') {
          var span = document.createElement('span');
          var cls = U.safeClass(child.getAttribute('class'));
          if (cls) span.className = cls;
          copy(child, span);
          to.appendChild(span);
        }
      }
    })(doc.body, parent);
  }

  function sourceCaption(spec) {
    var parsed = U.parseSourceSpec(spec);
    if (!parsed) return null;
    if (!parsed.start) return parsed.path;
    return parsed.path + ' · line' + (parsed.end !== parsed.start ? 's ' + parsed.start + '–' + parsed.end : ' ' + parsed.start);
  }

  function chip(text, kind) {
    return el('span', 'code-chip code-chip--' + kind, text);
  }

  /**
   * Builds <figure class="code-block"> from code text. opts: { text, lang, source, illustrative, checked, notes, compact }.
   * `notes` is the <ol class="code-notes"> whose Nth <li> explains the line marked @N. Returns { figure, lines } where
   * lines maps a note number to its line element.
   */
  function buildCodeBlock(opts) {
    var parsed = U.parseMarkers(opts.text);
    var plain = parsed.lines.map(function (l) { return l.text; }).join('\n');
    var html = highlightLines(plain, opts.lang, parsed.lines.length);
    var figure = el('figure', 'code-block' + (opts.compact ? ' code-block--compact' : ''));

    var cap = el('figcaption', 'code-cap');
    var label = U.languageLabel(opts.lang);
    if (label) cap.appendChild(el('span', 'code-lang', label));
    if (opts.source) {
      var where = sourceCaption(opts.source);
      if (where) cap.appendChild(chip('From ' + where, 'src'));
    }
    if (opts.illustrative) cap.appendChild(chip('Illustrative values', 'illustrative'));
    if (opts.checked) cap.appendChild(chip('Shape checked by a test', 'checked'));
    var copy = button('Copy', 'code-copy', null);
    copy.setAttribute('aria-label', 'Copy this code');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      copy.addEventListener('click', function () {
        navigator.clipboard.writeText(plain).then(function () {
          copy.textContent = 'Copied';
          setTimeout(function () { copy.textContent = 'Copy'; }, 1500);
        }, function () { /* copying is a courtesy */ });
      });
      cap.appendChild(copy);
    }
    figure.appendChild(cap);

    var pre = el('pre', 'code-pre');
    pre.tabIndex = 0; // a long line scrolls sideways, so keyboard users must be able to reach it
    var code = el('code', 'hljs');
    var byNote = {};
    var items = opts.notes ? opts.notes.querySelectorAll(':scope > li') : [];
    parsed.lines.forEach(function (line, i) {
      var row = el('span', 'code-line');
      var gutter = el('span', 'code-gutter');
      var text = el('span', 'code-text');
      if (html) appendHighlighted(text, html[i]);
      else text.textContent = line.text;
      if (line.note !== null && items[line.note - 1]) {
        var note = line.note;
        var b = button(String(note), 'note-btn', null);
        b.setAttribute('aria-haspopup', 'dialog');
        b.setAttribute('aria-label', 'Explain this line (note ' + note + ')');
        b.setAttribute('data-note', String(note));
        gutter.appendChild(b);
        byNote[note] = { row: row, line: line.text.trim(), item: items[note - 1] };
        b.addEventListener('click', function () { openPop(noteState(byNote[note], note)); });
      }
      row.appendChild(gutter);
      row.appendChild(text);
      code.appendChild(row);
    });
    pre.appendChild(code);
    figure.appendChild(pre);

    if (opts.notes && items.length) {
      opts.notes.hidden = true;
      var toggle = button('Show all ' + items.length + ' explanations', 'code-notes-toggle', null);
      toggle.setAttribute('aria-expanded', 'false');
      toggle.addEventListener('click', function () {
        var open = opts.notes.hidden;
        opts.notes.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.textContent = open ? 'Hide the list' : 'Show all ' + items.length + ' explanations';
      });
      figure.appendChild(toggle);
      figure.appendChild(opts.notes);
    }
    return { figure: figure, lines: byNote };
  }

  function enhanceCodeBlocks() {
    var blocks = Array.prototype.slice.call(document.querySelectorAll('pre.code'));
    blocks.forEach(function (pre) {
      var next = pre.nextElementSibling;
      var notes = next && next.matches('ol.code-notes') ? next : null;
      var built = buildCodeBlock({
        text: pre.textContent,
        lang: pre.getAttribute('data-lang'),
        source: pre.getAttribute('data-source'),
        illustrative: pre.hasAttribute('data-illustrative'),
        checked: pre.hasAttribute('data-schema'),
        notes: notes
      });
      pre.parentNode.replaceChild(built.figure, pre);
    });
  }

  // ------------------------------------------------------------------ pop-up

  var dialog = null;
  var parts = null;
  var stack = [];
  var activeRow = null;

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = el('dialog', 'learn-pop');
    dialog.setAttribute('aria-labelledby', 'learnPopTitle');
    var head = el('div', 'learn-pop-head');
    var titles = el('div', 'learn-pop-titles');
    parts = {
      kicker: el('p', 'learn-pop-kicker'),
      title: el('h2', 'learn-pop-title'),
      back: button('← Back', 'learn-pop-back', function () { stack.pop(); render(stack[stack.length - 1]); }),
      close: button('Close', 'learn-pop-close', function () { dialog.close(); }),
      body: el('div', 'learn-pop-body'),
      foot: el('div', 'learn-pop-foot')
    };
    parts.title.id = 'learnPopTitle';
    titles.appendChild(parts.kicker);
    titles.appendChild(parts.title);
    var actions = el('div', 'learn-pop-actions');
    actions.appendChild(parts.back);
    actions.appendChild(parts.close);
    head.appendChild(titles);
    head.appendChild(actions);
    dialog.appendChild(head);
    dialog.appendChild(parts.body);
    dialog.appendChild(parts.foot);
    // A click on the backdrop lands on the dialog element itself (its content fills the box, so clicks inside do not).
    dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', function () {
      stack = [];
      if (activeRow) activeRow.classList.remove('is-active');
      activeRow = null;
    });
    document.body.appendChild(dialog);
    return dialog;
  }

  function render(state) {
    if (activeRow) activeRow.classList.remove('is-active');
    activeRow = state.row || null;
    if (activeRow) activeRow.classList.add('is-active');
    parts.kicker.textContent = state.kicker || '';
    parts.kicker.hidden = !state.kicker;
    parts.title.textContent = state.title || '';
    parts.back.hidden = stack.length < 2;
    clear(parts.body);
    clear(parts.foot);
    state.build(parts.body);
    var links = state.links || [];
    parts.foot.hidden = links.length === 0;
    if (links.length) {
      parts.foot.appendChild(el('span', 'learn-pop-foot-label', 'Read more:'));
      links.forEach(function (link) {
        var a = el('a', null, link.text);
        a.href = link.href;
        parts.foot.appendChild(a);
      });
    }
    dialog.scrollTop = 0;
    parts.body.scrollTop = 0;
  }

  function openPop(state) {
    var d = ensureDialog();
    if (d.open) stack.push(state);
    else stack = [state];
    render(state);
    if (!d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
  }

  function paragraphs(body, list) {
    (list || []).forEach(function (text) { body.appendChild(el('p', null, text)); });
  }

  var WHO = { you: 'You', model: 'Model', code: 'Code', api: 'Outside API' };

  function whoChip(who) {
    return el('span', 'who who-' + who, WHO[who] || who);
  }

  function appendTable(body, rows) {
    if (!rows || !rows.length) return;
    body.appendChild(el('h3', 'learn-pop-h', 'Field by field'));
    var wrap = el('div', 'shape-table-wrap');
    var table = el('table', 'shape-table');
    var head = el('tr');
    ['Field', 'Type', 'Filled in by', 'How it is checked'].forEach(function (h) { head.appendChild(el('th', null, h)); });
    var thead = el('thead');
    thead.appendChild(head);
    table.appendChild(thead);
    var tbody = el('tbody');
    rows.forEach(function (row) {
      var tr = el('tr');
      tr.appendChild(el('td', 'shape-name', row.name));
      tr.appendChild(el('td', null, row.type));
      var who = el('td');
      who.appendChild(whoChip(row.who));
      tr.appendChild(who);
      tr.appendChild(el('td', null, row.check));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    body.appendChild(wrap);
  }

  function termState(id) {
    var entry = termById(id);
    if (!entry) return null;
    return {
      kicker: 'Glossary',
      title: entry.term,
      links: entry.learn,
      build: function (body) {
        body.appendChild(el('p', 'learn-pop-lead', entry.short));
        paragraphs(body, entry.body);
        if (entry.example) {
          body.appendChild(el('p', 'learn-pop-label', 'Example'));
          body.appendChild(buildCodeBlock({ text: entry.example.code, lang: entry.example.lang, compact: true }).figure);
        }
        if (entry.see && entry.see.length) {
          var see = el('p', 'learn-pop-see');
          see.appendChild(el('span', 'learn-pop-label', 'See also: '));
          entry.see.forEach(function (otherId) {
            var other = termById(otherId);
            if (!other) return;
            see.appendChild(button(other.term, 'term-chip', function () { var s = termState(otherId); if (s) openPop(s); }));
          });
          body.appendChild(see);
        }
      }
    };
  }

  function shapeState(id) {
    var entry = shapes[id];
    if (!entry) return null;
    return {
      kicker: entry.kicker,
      title: entry.title,
      links: entry.links,
      build: function (body) {
        paragraphs(body, entry.intro);
        (entry.blocks || []).forEach(function (block) {
          body.appendChild(el('p', 'learn-pop-label', block.label));
          body.appendChild(buildCodeBlock({
            text: block.code,
            lang: block.lang,
            source: block.source,
            illustrative: block.illustrative,
            checked: !!block.schema,
            compact: true
          }).figure);
          (block.notes || []).forEach(function (n) { body.appendChild(el('p', 'learn-pop-note', n)); });
        });
        appendTable(body, entry.table);
      }
    };
  }

  function noteState(info, number) {
    var item = info.item;
    var title = 'Note ' + number;
    var strong = item.firstElementChild && item.firstElementChild.tagName === 'STRONG' ? item.firstElementChild : null;
    if (strong) title = strong.textContent.replace(/[.:]\s*$/, '');
    return {
      kicker: 'About this line',
      title: title,
      row: info.row,
      build: function (body) {
        var shown = el('pre', 'learn-pop-line');
        shown.textContent = info.line;
        body.appendChild(shown);
        var text = el('div', 'learn-pop-explain');
        Array.prototype.forEach.call(item.childNodes, function (node) {
          if (node === strong) return;
          text.appendChild(node.cloneNode(true));
        });
        body.appendChild(text);
      }
    };
  }

  // ------------------------------------------------------------------ chrome

  function lessonNumber() {
    var lessons = pagesInfo.pages.filter(function (p) { return p.id !== 'glossary' && p.id !== 'index'; });
    for (var i = 0; i < lessons.length; i++) if (lessons[i].id === currentId) return { n: i + 1, of: lessons.length };
    return null;
  }

  function buildHeader() {
    var header = document.getElementById('learnHeader');
    if (!header) return;
    var inner = el('div', 'container');
    var brand = el('div', 'learn-brand');
    var link = el('a', 'brand-link');
    link.href = '/';
    var img = document.createElement('img');
    img.src = '/img/logos/accenture-logo.svg';
    img.alt = 'Accenture';
    img.width = 122;
    img.height = 32;
    link.appendChild(img);
    var product = el('span', 'brand-product', 'Grant');
    product.appendChild(el('span', 'brand-flow', 'Flow'));
    link.appendChild(product);
    brand.appendChild(link);
    var nav = el('nav');
    nav.setAttribute('aria-label', 'Main');
    var ul = el('ul');
    [['Home', '/'], ['Find grants', '/chat.html'], ['Assess a project', '/chat.html?mode=nofo'], ['Learn', '/learn/']].forEach(function (item) {
      var li = el('li');
      var a = el('a', null, item[0]);
      a.href = item[1];
      if (item[0] === 'Learn') a.setAttribute('aria-current', 'page');
      li.appendChild(a);
      ul.appendChild(li);
    });
    nav.appendChild(ul);
    var menu = button('Lessons', 'learn-menu-btn', null);
    menu.setAttribute('aria-controls', 'learnSidebar');
    menu.setAttribute('aria-expanded', 'false');
    menu.addEventListener('click', function () {
      var side = document.getElementById('learnSidebar');
      if (!side) return;
      var open = !side.classList.contains('is-open');
      side.classList.toggle('is-open', open);
      menu.setAttribute('aria-expanded', String(open));
    });
    inner.appendChild(brand);
    inner.appendChild(nav);
    inner.appendChild(menu);
    header.appendChild(inner);
  }

  function buildSidebar() {
    var side = document.getElementById('learnSidebar');
    if (!side) return;
    side.appendChild(el('p', 'learn-side-title', 'Lessons'));
    var list = el('ol', 'learn-lessons');
    pagesInfo.pages.forEach(function (page) {
      var li = el('li');
      var a = el('a', null, page.title);
      a.href = '/learn/' + (page.file === 'index.html' ? '' : page.file);
      if (page.id === currentId) {
        a.setAttribute('aria-current', 'page');
        li.className = 'is-current';
      }
      li.appendChild(a);
      if (page.id === currentId) {
        var heads = document.querySelectorAll('#content h2[id]');
        if (heads.length) {
          var toc = el('ul', 'learn-toc');
          toc.setAttribute('aria-label', 'On this page');
          Array.prototype.forEach.call(heads, function (h) {
            var item = el('li');
            var t = el('a', null, h.textContent);
            t.href = '#' + h.id;
            item.appendChild(t);
            toc.appendChild(item);
          });
          li.appendChild(toc);
        }
      }
      list.appendChild(li);
    });
    side.appendChild(list);
    if (pagesInfo.soon.length) {
      side.appendChild(el('p', 'learn-side-title', 'Coming in the next batches'));
      var soon = el('ul', 'learn-soon');
      pagesInfo.soon.forEach(function (page) {
        var li = el('li', null, page.title);
        li.title = page.summary;
        soon.appendChild(li);
      });
      side.appendChild(soon);
    }
  }

  function buildMeta() {
    var meta = document.querySelector('[data-lesson-meta]');
    if (!meta) return;
    var page = pagesInfo.pages.filter(function (p) { return p.id === currentId; })[0];
    var n = lessonNumber();
    var label = currentId === 'glossary' ? 'Reference' : currentId === 'index' ? 'Start here' : n ? 'Lesson ' + n.n + ' of ' + n.of : '';
    meta.textContent = label + (page ? (label ? ' · ' : '') + 'about ' + page.minutes + ' minutes' : '');
  }

  function buildPager() {
    var main = document.getElementById('content');
    if (!main) return;
    var all = pagesInfo.pages;
    var index = -1;
    all.forEach(function (p, i) { if (p.id === currentId) index = i; });
    if (index < 0) return;
    var nav = el('nav', 'learn-pager');
    nav.setAttribute('aria-label', 'Lesson navigation');
    function link(page, direction) {
      var a = el('a', 'learn-pager-' + direction);
      a.href = '/learn/' + (page.file === 'index.html' ? '' : page.file);
      a.appendChild(el('span', 'learn-pager-dir', direction === 'prev' ? '← Previous' : 'Next →'));
      a.appendChild(el('span', 'learn-pager-title', page.title));
      return a;
    }
    if (index > 0) nav.appendChild(link(all[index - 1], 'prev'));
    if (index < all.length - 1) nav.appendChild(link(all[index + 1], 'next'));
    main.appendChild(nav);
  }

  // ------------------------------------------------------------------ glossary page

  function buildGlossary() {
    var rootEl = document.getElementById('glossaryRoot');
    if (!rootEl) return;
    var sorted = glossary.slice().sort(function (a, b) { return a.term.toLowerCase() < b.term.toLowerCase() ? -1 : 1; });
    var search = el('input', 'gl-search');
    search.type = 'search';
    search.id = 'glossarySearch';
    search.setAttribute('autocomplete', 'off');
    var label = el('label', 'gl-search-label', 'Filter the terms');
    label.setAttribute('for', 'glossarySearch');
    var status = el('p', 'gl-status');
    status.setAttribute('role', 'status');
    rootEl.appendChild(label);
    rootEl.appendChild(search);
    rootEl.appendChild(status);
    var entries = sorted.map(function (term) {
      var article = el('article', 'gl-entry');
      article.id = term.id;
      article.setAttribute('tabindex', '-1');
      article.appendChild(el('h3', null, term.term));
      article.appendChild(el('p', 'gl-short', term.short));
      paragraphs(article, term.body);
      if (term.example) article.appendChild(buildCodeBlock({ text: term.example.code, lang: term.example.lang, compact: true }).figure);
      var extras = el('p', 'gl-see');
      var any = false;
      (term.see || []).forEach(function (id) {
        var other = termById(id);
        if (!other) return;
        if (!any) { extras.appendChild(el('span', 'learn-pop-label', 'See also: ')); any = true; }
        var a = el('a', null, other.term);
        a.href = '#' + id;
        extras.appendChild(a);
      });
      (term.learn || []).forEach(function (link) {
        if (!any) { extras.appendChild(el('span', 'learn-pop-label', 'Read more: ')); any = true; } else extras.appendChild(document.createTextNode(' · '));
        var a = el('a', null, link.text);
        a.href = link.href;
        extras.appendChild(a);
      });
      if (any) article.appendChild(extras);
      rootEl.appendChild(article);
      return { node: article, text: (term.term + ' ' + term.short + ' ' + term.body.join(' ')).toLowerCase() };
    });
    function filter() {
      var q = search.value.trim().toLowerCase();
      var shown = 0;
      entries.forEach(function (e) {
        var hit = !q || e.text.indexOf(q) !== -1;
        e.node.hidden = !hit;
        if (hit) shown++;
      });
      status.textContent = shown + ' of ' + entries.length + ' terms shown';
    }
    search.addEventListener('input', filter);
    filter();
    if (location.hash.length > 1) {
      var target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (target) { target.scrollIntoView(); target.focus({ preventScroll: true }); }
    }
  }

  // ------------------------------------------------------------------ wiring

  function wireTriggers() {
    Array.prototype.forEach.call(document.querySelectorAll('button.term, button.hop, button.shape'), function (b) {
      b.type = 'button';
      b.setAttribute('aria-haspopup', 'dialog');
    });
    document.addEventListener('click', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-term], [data-hop], [data-shape]') : null;
      if (!target || target.closest('dialog')) return;
      var state = null;
      if (target.hasAttribute('data-term')) state = termState(target.getAttribute('data-term'));
      else if (target.hasAttribute('data-hop')) state = shapeState(target.getAttribute('data-hop'));
      else state = shapeState(target.getAttribute('data-shape'));
      if (state) openPop(state);
    });
  }

  function init() {
    buildHeader();
    buildMeta();
    enhanceCodeBlocks();
    buildGlossary();
    buildSidebar();
    buildPager();
    wireTriggers();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
