/**
 * Agency list page: makes the one call POST /v1/agencies/search (through the server) and explains what came back.
 * Every value from the server is written with textContent; nothing is inserted as HTML.
 */
(function () {
  'use strict';

  var U = window.CatalogUtil;
  var els = {
    message: document.getElementById('agMessage'),
    go: document.getElementById('agGo'),
    refresh: document.getElementById('agRefresh'),
    result: document.getElementById('agResult')
  };
  var BROWSE_LIMIT = 100;
  var data = null;
  var filter = { q: '', openOnly: false };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function say(text, kind) {
    els.message.textContent = text || '';
    els.message.className = 'data-message' + (kind ? ' data-message--' + kind : '');
    els.message.hidden = !text;
  }

  function api(path, options) {
    return fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' }, cache: 'no-store' }, options || {})).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok || body.success === false) throw new Error(body.error || 'Something went wrong. Please try again.');
        return body.data;
      });
    });
  }

  function section(title, lead) {
    var box = el('section');
    box.appendChild(el('h3', 'data-h3', title));
    if (lead) box.appendChild(el('p', 'data-lead', lead));
    return box;
  }

  function tile(label, value, note) {
    var t = el('div', 'data-tile');
    t.appendChild(el('div', 'data-tile-value', value));
    t.appendChild(el('div', 'data-tile-label', label));
    if (note) t.appendChild(el('div', 'data-tile-note', note));
    return t;
  }

  function jsonBlock(value) {
    var pre = el('pre', 'data-schema-json');
    pre.appendChild(el('code', null, JSON.stringify(value, null, 2)));
    pre.tabIndex = 0;
    return pre;
  }

  function table(headers, rows) {
    var box = el('div', 'data-table data-table--wide');
    var t = el('table', 'data-grid');
    var thead = el('thead');
    var head = el('tr');
    headers.forEach(function (h) { head.appendChild(el('th', null, h)); });
    thead.appendChild(head);
    t.appendChild(thead);
    var body = el('tbody');
    rows.forEach(function (cells) {
      var tr = el('tr');
      cells.forEach(function (c, i) {
        var cell = el(i === 0 ? 'th' : 'td');
        if (i === 0) cell.scope = 'row';
        if (c instanceof Node) cell.appendChild(c);
        else cell.textContent = c;
        tr.appendChild(cell);
      });
      body.appendChild(tr);
    });
    t.appendChild(body);
    box.appendChild(t);
    return box;
  }

  function code(text) {
    return el('code', null, text);
  }

  /* ---------- 2. what was sent ---------- */

  function renderSent(d) {
    var box = section('2. What was sent', 'This is the whole request. Nothing the user typed is part of it.');
    var facts = el('ul', 'data-facts');
    var method = el('li');
    method.appendChild(document.createTextNode('Method and address: '));
    method.appendChild(code(d.request.method + ' ' + d.request.url));
    facts.appendChild(method);
    d.request.headers.forEach(function (h) {
      var li = el('li');
      li.appendChild(document.createTextNode('Header '));
      li.appendChild(code(h.name));
      li.appendChild(document.createTextNode(': ' + h.value));
      facts.appendChild(li);
    });
    box.appendChild(facts);
    box.appendChild(el('p', 'data-note', 'Body (the paging instructions: page 1, up to 5,000 agencies, sorted by code):'));
    box.appendChild(jsonBlock(d.request.body));
    return box;
  }

  /* ---------- 3. what came back ---------- */

  function sentence(text) {
    return el('p', 'data-lead', text);
  }

  function renderBack(d) {
    var r = d.report;
    var box = section('3. What came back');
    var when = U.formatWhen(d.fetchedAt) || d.fetchedAt;
    box.appendChild(sentence(
      d.cached
        ? 'This answer was kept from the call made at ' + when + ' (the API was not called again). Use "Call again" to send a new request.'
        : 'The API answered at ' + when + ' with HTTP 200 in ' + U.formatCount(d.elapsedMs) + ' ms, about ' + U.formatBytes(d.response.bytes) + ' of JSON.'
    ));

    var tiles = el('div', 'data-tiles');
    tiles.appendChild(tile('Agencies returned', U.formatCount(r.returned), r.apiTotalRecords !== null ? 'the API says ' + U.formatCount(r.apiTotalRecords) + ' exist' : null));
    tiles.appendChild(tile('Usable', U.formatCount(r.usable), U.formatCount(r.testAgencies) + ' test entries left out' + (r.unreadable ? ', ' + U.formatCount(r.unreadable) + ' unreadable' : '')));
    tiles.appendChild(tile('Top-level agencies', U.formatCount(r.topLevel), 'departments and independent agencies'));
    tiles.appendChild(tile('Sub-agencies', U.formatCount(r.subAgencies), 'offices and programs inside them'));
    tiles.appendChild(tile('With open listings', U.formatCount(r.withOpenListings), U.percent(r.withOpenListings, r.usable) + ' of usable; ' + U.formatCount(r.topLevelWithOpenListings) + ' top-level'));
    box.appendChild(tiles);

    var points = el('ul', 'data-facts data-facts--plain');
    points.appendChild(el('li', null, 'Each entry is one agency: a code, a name, its parent (if any) and the statuses of the listings it has. The call returns no grants.'));
    points.appendChild(el('li', null, 'Only ' + U.formatCount(r.withOpenListings) + ' of ' + U.formatCount(r.usable) + ' agencies (' + U.percent(r.withOpenListings, r.usable) + ') have a posted or forecasted listing right now. The rest have only closed or archived listings, or none. When a name matches several agencies, Find grants prefers the ones with open listings.'));
    var deepest = r.depth.reduce(function (m, row) { return Math.max(m, Number(row.key)); }, 0);
    if (deepest) points.appendChild(el('li', null, 'Codes go up to ' + deepest + ' level' + (deepest === 1 ? '' : 's') + ' deep: one word for a top-level agency (DOT), one more part for each level below it (DOT-FHWA).'));
    points.appendChild(el('li', null, 'Names need care: ' + U.formatCount(r.names.withStraySpaces) + ' have stray spaces, ' + U.formatCount(r.names.allCapitals) + ' are written in capitals, and ' + U.formatCount(r.names.sharedBySeveral) + ' name' + (r.names.sharedBySeveral === 1 ? ' is' : 's are') + ' used by more than one agency. That is why the code compares cleaned-up names and prefers an exact code match.'));
    box.appendChild(points);
    return box;
  }

  /* ---------- 4. what each field means ---------- */

  var FIELDS = [
    ['agency_code', 'The code the grant search filters on, and the code on each listing. A top-level agency is one word (DOT); each level below adds a part (DOT-FHWA). The depth is counted above.'],
    ['agency_name', 'The name. It is not unique and not always tidy: the department code DOT is "Department of Transportation", but its child DOT-DOT is "DEPARTMENT OF TRANSPORTATION", and some names are program codes.'],
    ['agency_id', 'An internal identifier (a UUID). Not used by GrantFlow.'],
    ['top_level_agency', 'null for a top-level agency; otherwise the parent agency (its code, id and name).'],
    ['opportunity_statuses', 'Which statuses of listing the agency has: posted, forecasted, closed, archived. This is how the page knows which agencies have open listings.'],
    ['is_test_agency', 'True for test entries. GrantFlow leaves them out.'],
    ['created_at, updated_at', 'When the entry was created and last changed. Not used by GrantFlow.']
  ];

  function renderFields(d) {
    var box = section('4. What each field means', 'The wording comes from the project\'s notes on the API (docs/SIMPLER_GRANTS_API_DATA.md, section 4), written from the API\'s OpenAPI document and a live call.');
    box.appendChild(table(['Field', 'Meaning'], FIELDS.map(function (f) { return [code(f[0]), f[1]]; })));
    if (d.report.samples.length) {
      box.appendChild(el('h4', 'data-h3', 'Two entries exactly as the API sent them'));
      box.appendChild(el('p', 'data-note', 'The first top-level agency with open listings, then the first sub-agency with open listings. Long text is cut short.'));
      d.report.samples.forEach(function (sample) { box.appendChild(jsonBlock(sample)); });
    }
    return box;
  }

  /* ---------- 5. how the list is organised ---------- */

  function renderOrganised(d) {
    var r = d.report;
    var box = section('5. How the list is organised', 'Top-level agencies and how many sub-agencies each has. The largest are shown.');
    box.appendChild(table(
      ['Top-level agency', 'Name', 'Sub-agencies', 'Sub-agencies with open listings'],
      r.largestParents.map(function (p) { return [code(p.code), p.name, U.formatCount(p.subAgencies), U.formatCount(p.subAgenciesWithOpenListings)]; })
    ));
    return box;
  }

  /* ---------- 6. how GrantFlow uses it ---------- */

  function renderUse() {
    var box = section('6. How Find grants uses this list');
    var steps = el('ol', 'data-facts data-facts--plain');
    [
      'The call is made only when the language model reports that the user named an agency (for example "from FHWA"). If no agency is named, the list is never requested.',
      'The list is kept for 6 hours, so most searches reuse it.',
      'The user\'s agency words are matched, in this order, against: an agency code; a full agency name; the last part of a sub-agency code; a whole-word phrase inside an agency name (4 or more characters). The first rule that finds something wins.',
      'If a rule finds several agencies, the ones with open listings are preferred, then top-level agencies. If it is still more than one, the filter is dropped rather than guessed.',
      'The matched code goes into the grant search as a filter: top_level_agency for a top-level agency, agency for a sub-agency. The results screen shows the filter together with the user\'s own words.',
      'If the list cannot be loaded, the agency filter is left out and the search continues without it.'
    ].forEach(function (text) { steps.appendChild(el('li', null, text)); });
    box.appendChild(steps);
    return box;
  }

  /* ---------- 7. browse ---------- */

  function renderBrowse(d) {
    var box = section('7. Browse every agency');
    var bar = el('div', 'data-filters');
    var searchWrap = el('label', 'data-filter');
    searchWrap.appendChild(el('span', null, 'Search code or name'));
    var input = el('input');
    input.type = 'search';
    input.maxLength = 100;
    input.value = filter.q;
    searchWrap.appendChild(input);
    bar.appendChild(searchWrap);
    var openWrap = el('label', 'data-filter');
    openWrap.appendChild(el('span', null, 'Show'));
    var select = el('select');
    [['', 'All agencies'], ['open', 'Only with open listings']].forEach(function (o) {
      var option = el('option', null, o[1]);
      option.value = o[0];
      select.appendChild(option);
    });
    select.value = filter.openOnly ? 'open' : '';
    openWrap.appendChild(select);
    bar.appendChild(openWrap);
    box.appendChild(bar);

    var holder = el('div');
    box.appendChild(holder);

    function draw() {
      clear(holder);
      var needle = filter.q.trim().toLowerCase();
      var matches = d.report.agencies.filter(function (a) {
        if (filter.openOnly && !a.hasOpenListings) return false;
        return !needle || a.code.toLowerCase().indexOf(needle) !== -1 || a.name.toLowerCase().indexOf(needle) !== -1;
      });
      holder.appendChild(el('p', 'data-note', U.formatCount(matches.length) + ' of ' + U.formatCount(d.report.agencies.length) + ' agencies match' + (matches.length > BROWSE_LIMIT ? '; the first ' + BROWSE_LIMIT + ' are shown. Narrow the search to see others.' : '.')));
      if (!matches.length) return;
      holder.appendChild(table(
        ['Code', 'Name', 'Parent', 'Listing statuses'],
        matches.slice(0, BROWSE_LIMIT).map(function (a) { return [code(a.code), a.name, a.parent || '(top level)', a.statuses.length ? a.statuses.join(', ') : 'none']; })
      ));
    }

    input.addEventListener('input', function () { filter.q = input.value; draw(); });
    select.addEventListener('change', function () { filter.openOnly = select.value === 'open'; draw(); });
    draw();
    return box;
  }

  /* ---------- the call ---------- */

  function render(d) {
    data = d;
    clear(els.result);
    [renderSent, renderBack, renderFields, renderOrganised, renderUse, renderBrowse].forEach(function (fn) { els.result.appendChild(fn(d)); });
    els.refresh.hidden = false;
  }

  var busy = false;
  function call(refresh) {
    if (busy) return;
    busy = true;
    els.go.disabled = true;
    els.refresh.disabled = true;
    say('Calling Simpler.Grants.gov…');
    api('/api/agencies/fetch', { method: 'POST', body: JSON.stringify(refresh ? { refresh: true } : {}) })
      .then(function (d) {
        say('');
        render(d);
      })
      .catch(function (error) { say(error.message, 'error'); })
      .then(function () {
        busy = false;
        els.go.disabled = false;
        els.refresh.disabled = false;
      });
  }

  els.go.addEventListener('click', function () { call(false); });
  els.refresh.addEventListener('click', function () { call(true); });
})();
