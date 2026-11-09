/**
 * Grants data page: starts the download, shows its progress, and draws the statistics and the listing table.
 * Every value from the server is written with textContent; nothing is inserted as HTML.
 */
(function () {
  'use strict';

  var U = window.CatalogUtil;
  var POLL_MS = 1500;

  var TITLE = 'Open and forecasted listings';
  var BLURB = 'Asks Simpler.Grants.gov for every open and forecasted listing, then fetches each one on its own. It takes a while (about a second per listing), and the progress bar shows how far it has got.';

  var els = {
    message: document.getElementById('dataMessage'),
    cards: document.getElementById('dataCards'),
    cancel: document.getElementById('dataCancel'),
    stats: document.getElementById('statsRoot'),
    schema: document.getElementById('schemaRoot'),
    schemaLead: document.getElementById('schemaLead'),
    schemaTabData: document.getElementById('schemaTabData'),
    schemaTabFull: document.getElementById('schemaTabFull'),
    listings: document.getElementById('listingsRoot')
  };

  var status = null;
  var statsData = null;
  var pollTimer = null;
  var wasRunning = false;
  var busy = false;
  var schemaView = 'data';
  var fullSchema = null;
  var fullSchemaState = 'idle';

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
        if (!res.ok || body.success === false) {
          var error = new Error(body.error || 'Something went wrong. Please try again.');
          error.retryable = !!body.retryable;
          throw error;
        }
        return body.data;
      });
    });
  }

  /* ---------- downloads ---------- */

  function renderCards() {
    clear(els.cards);
    var running = U.anyRunning(status);
    var state = status.job;
    var manifest = status.manifest;

    var card = el('div', 'card data-card');
    card.appendChild(el('h3', null, TITLE));
    card.appendChild(el('p', 'data-blurb', BLURB));

    var line = el('p', 'data-state');
    var saved = state.status === 'idle' && manifest;
    line.appendChild(el('span', 'data-pill data-pill--' + (saved ? 'done' : state.status), saved ? 'Saved' : U.stateLabel(state.status)));
    line.appendChild(document.createTextNode(' ' + (saved ? 'Last download is saved below.' : state.message)));
    card.appendChild(line);

    if (state.status === 'running') {
      var fraction = U.progressFraction(state);
      var bar = el('progress', 'data-progress');
      bar.max = 1;
      if (fraction !== null) bar.value = fraction;
      bar.setAttribute('aria-label', 'Download progress');
      card.appendChild(bar);
      card.appendChild(el('p', 'data-progress-text', U.progressText(state)));
    }

    if (manifest) {
      var facts = el('ul', 'data-facts');
      facts.appendChild(el('li', null, U.formatCount(manifest.kept) + ' open and forecasted listings saved (' + U.formatBytes(manifest.bytes) + ').'));
      facts.appendChild(el('li', null, 'Downloaded ' + (U.formatWhen(manifest.finishedAt) || 'earlier') + '.'));
      facts.appendChild(el('li', null, 'The search found ' + U.formatCount(manifest.detail.requested) + ' listings in ' + U.formatCount(manifest.search.pages) + ' page' + (manifest.search.pages === 1 ? '' : 's') + '; each was then fetched on its own.'));
      if (manifest.detail.failed) facts.appendChild(el('li', 'data-schema-partial', U.formatCount(manifest.detail.failed) + ' could not be fetched and are missing from the saved copy.'));
      if (manifest.search.duplicates) facts.appendChild(el('li', null, U.formatCount(manifest.search.duplicates) + ' repeated listings in the search were dropped.'));
      if (manifest.detail.formsTrimmed) facts.appendChild(el('li', null, U.formatCount(manifest.detail.formsTrimmed) + ' large application-form definitions were removed from the saved listings.'));
      card.appendChild(facts);
    }

    var actions = el('div', 'data-actions');
    var go = el('button', 'btn btn-primary', manifest ? 'Download again' : 'Download');
    go.type = 'button';
    go.disabled = running || busy || !status.configured;
    go.addEventListener('click', start);
    actions.appendChild(go);
    if (manifest) {
      var save = el('a', 'btn btn-secondary', 'Save the listings (.jsonl)');
      save.href = '/api/catalog/file';
      save.setAttribute('download', '');
      actions.appendChild(save);
    }
    card.appendChild(actions);
    els.cards.appendChild(card);

    els.cancel.hidden = !running;
    if (!status.configured) say('Downloading is switched off: this server has no Simpler.Grants.gov key (SIMPLER_GRANTS_API_KEY).', 'warn');
  }

  function start() {
    busy = true;
    say('');
    renderCards();
    api('/api/catalog/start', { method: 'POST', body: '{}' })
      .then(function (state) {
        busy = false;
        status = Object.assign({ configured: true }, state);
        renderCards();
        poll();
      })
      .catch(function (error) {
        busy = false;
        say(error.message, 'error');
        renderCards();
      });
  }

  function cancel() {
    api('/api/catalog/cancel', { method: 'POST', body: '{}' }).then(function (state) {
      status = Object.assign({ configured: true }, state);
      renderCards();
    }).catch(function (error) { say(error.message, 'error'); });
  }

  function poll() {
    clearTimeout(pollTimer);
    api('/api/catalog/status')
      .then(function (state) {
        status = state;
        var running = U.anyRunning(status);
        renderCards();
        if (wasRunning && !running) {
          failureMessage();
          loadStats();
        }
        wasRunning = running;
        if (running) pollTimer = setTimeout(poll, POLL_MS);
      })
      .catch(function (error) {
        say(error.message, 'error');
        pollTimer = setTimeout(poll, POLL_MS * 4);
      });
  }

  function failureMessage() {
    var job = status.job;
    if (job.status === 'failed') say(TITLE + ': ' + job.message, 'error');
    else if (job.status === 'cancelled') say('Cancelled. Anything saved earlier is untouched.', 'warn');
    else say('Finished.', 'ok');
  }

  /* ---------- statistics ---------- */

  function loadStats() {
    return api('/api/catalog/stats')
      .then(function (data) {
        statsData = data;
        renderStats();
        return loadListings(1);
      })
      .catch(function (error) { say(error.message, 'error'); });
  }

  function tile(label, value, note) {
    var t = el('div', 'data-tile');
    t.appendChild(el('div', 'data-tile-value', value));
    t.appendChild(el('div', 'data-tile-label', label));
    if (note) t.appendChild(el('div', 'data-tile-note', note));
    return t;
  }

  function barTable(title, rows, options) {
    options = options || {};
    var box = el('section', 'data-table');
    box.appendChild(el('h4', null, title));
    if (!rows || !rows.length) {
      box.appendChild(el('p', 'data-empty', 'Nothing to show.'));
      return box;
    }
    var max = rows.reduce(function (m, r) { return Math.max(m, r.count); }, 0);
    var list = el('ol', 'data-bars');
    rows.slice(0, options.limit || rows.length).forEach(function (row) {
      var item = el('li');
      item.appendChild(el('span', 'data-bar-label', options.label ? options.label(row.key) : row.key));
      var track = el('span', 'data-bar-track');
      var fill = el('span', 'data-bar-fill');
      fill.style.width = U.barWidth(row.count, max) + '%';
      track.appendChild(fill);
      item.appendChild(track);
      item.appendChild(el('span', 'data-bar-count', U.formatCount(row.count) + (options.of ? ' · ' + U.percent(row.count, options.of) : '')));
      list.appendChild(item);
    });
    box.appendChild(list);
    return box;
  }

  function moneyRow(label, m, total) {
    var tr = el('tr');
    tr.appendChild(el('th', null, label));
    tr.appendChild(el('td', null, U.formatCount(m.filled) + ' (' + U.percent(m.filled, total) + ')'));
    tr.appendChild(el('td', null, U.formatCount(m.zero)));
    tr.appendChild(el('td', null, U.formatMoney(m.min) || '–'));
    tr.appendChild(el('td', null, U.formatMoney(m.median) || '–'));
    tr.appendChild(el('td', null, U.formatMoney(m.max) || '–'));
    return tr;
  }

  function moneyTable(stats) {
    var box = el('section', 'data-table data-table--wide');
    box.appendChild(el('h4', null, 'Money fields'));
    var table = el('table', 'data-grid');
    var head = el('tr');
    ['Field', 'Filled', 'Exactly 0', 'Smallest above 0', 'Median', 'Largest'].forEach(function (h) { head.appendChild(el('th', null, h)); });
    var thead = el('thead');
    thead.appendChild(head);
    table.appendChild(thead);
    var body = el('tbody');
    body.appendChild(moneyRow('Award ceiling', stats.awardCeiling, stats.total));
    body.appendChild(moneyRow('Award floor', stats.awardFloor, stats.total));
    body.appendChild(moneyRow('Estimated total program funding', stats.programFunding, stats.total));
    table.appendChild(body);
    box.appendChild(table);
    return box;
  }

  function findingCard(f) {
    var card = el('div', 'data-finding');
    var top = el('div', 'data-finding-top');
    top.appendChild(el('span', 'data-finding-title', f.title));
    top.appendChild(el('span', 'data-finding-figure', U.formatCount(f.count) + ' of ' + U.formatCount(f.of) + ' · ' + U.percent(f.count, f.of)));
    card.appendChild(top);
    var track = el('div', 'data-bar-track');
    var fill = el('span', 'data-bar-fill');
    fill.style.width = U.barWidth(f.count, f.of) + '%';
    track.appendChild(fill);
    card.appendChild(track);
    card.appendChild(el('p', 'data-finding-note', f.note));
    return card;
  }

  function renderStats() {
    clear(els.stats);
    var current = statsData;
    if (!current) {
      els.stats.appendChild(el('p', 'data-empty', 'Nothing has been downloaded yet. Use the Download button above, and the statistics will appear here.'));
      renderSchemaSection();
      return;
    }
    var s = current.stats;

    var tiles = el('div', 'data-tiles');
    var posted = s.byStatus.filter(function (r) { return r.key === 'posted'; })[0];
    var forecasted = s.byStatus.filter(function (r) { return r.key === 'forecasted'; })[0];
    tiles.appendChild(tile('Open and forecasted listings', U.formatCount(s.total)));
    tiles.appendChild(tile('Open (posted)', U.formatCount(posted ? posted.count : 0)));
    tiles.appendChild(tile('Forecasted', U.formatCount(forecasted ? forecasted.count : 0)));
    tiles.appendChild(tile('Top-level agencies', U.formatCount(s.distinctTopLevelAgencies), U.formatCount(s.distinctAgencies) + ' agencies and sub-agencies'));
    els.stats.appendChild(tiles);
    els.stats.appendChild(documentsSection(s));
    if (s.unreadable || current.unreadableLines) {
      els.stats.appendChild(el('p', 'data-message data-message--warn', U.formatCount(s.unreadable + current.unreadableLines) + ' records could not be read and are not counted.'));
    }

    els.stats.appendChild(el('h3', 'data-h3', 'Findings that matter'));
    els.stats.appendChild(el('p', 'data-lead', 'Each line is measured on the data above. The note says why it matters for anything built on it.'));
    var findings = el('div', 'data-findings');
    s.findings.forEach(function (f) { findings.appendChild(findingCard(f)); });
    els.stats.appendChild(findings);

    els.stats.appendChild(el('h3', 'data-h3', 'How the listings are spread'));
    var grid = el('div', 'data-grid-2');
    grid.appendChild(barTable('By top-level agency (top 15)', s.topLevelAgencies, { of: s.total }));
    grid.appendChild(barTable('By funding category (a listing can have several)', s.fundingCategories, { label: U.humanize, limit: 15 }));
    grid.appendChild(barTable('By funding instrument', s.fundingInstruments, { label: U.humanize }));
    grid.appendChild(barTable('By applicant type (a listing can list several)', s.applicantTypes, { label: U.humanize }));
    grid.appendChild(barTable('By listing category', s.byCategory, { label: U.humanize, of: s.total }));
    grid.appendChild(barTable('Posted, by month', s.postedByMonth.slice(-18), { }));
    els.stats.appendChild(grid);
    els.stats.appendChild(moneyTable(s));

    if (s.newestUpdate) els.stats.appendChild(el('p', 'data-lead', 'The most recently changed listing was updated ' + (U.formatWhen(s.newestUpdate) || s.newestUpdate) + '.'));

    renderSchemaSection();
  }

  /* ---------- JSON Schema of a listing ---------- */

  function typeCell(types) {
    return types.join(' | ');
  }

  function presenceText(f) {
    if (f.present === f.of && f.nulls === 0) return 'always';
    if (f.present === f.of && f.nulls === f.present) return 'always null';
    var text = U.formatCount(f.present) + ' of ' + U.formatCount(f.of);
    if (f.nulls) text += ', ' + U.formatCount(f.nulls) + ' null';
    return text;
  }

  function schemaTable(fields) {
    var box = el('div', 'data-table data-table--wide');
    var table = el('table', 'data-grid data-schema');
    var thead = el('thead');
    var head = el('tr');
    ['Field', 'Type', 'Present', 'Notes'].forEach(function (h) { head.appendChild(el('th', null, h)); });
    thead.appendChild(head);
    table.appendChild(thead);
    var body = el('tbody');
    fields.forEach(function (f) {
      var tr = el('tr');
      var depth = (f.path.match(/[.\[]/g) || []).length;
      var name = el('th', 'data-schema-path');
      name.scope = 'row';
      name.style.paddingLeft = (0.625 + Math.min(depth, 4) * 0.75) + 'rem';
      name.appendChild(el('code', null, f.path));
      tr.appendChild(name);
      tr.appendChild(el('td', null, typeCell(f.types)));
      tr.appendChild(el('td', f.present === f.of && f.nulls === 0 ? '' : 'data-schema-partial', presenceText(f)));
      tr.appendChild(el('td', 'data-schema-notes', f.notes.join('; ')));
      body.appendChild(tr);
    });
    table.appendChild(body);
    box.appendChild(table);
    return box;
  }

  function saveSchema(text, fileName) {
    try {
      var blob = new Blob([text], { type: 'application/schema+json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    } catch (e) {
      say('The schema could not be saved from this browser. Select the text and copy it instead.', 'warn');
    }
  }

  function copySchema(text, button) {
    var done = function () {
      button.textContent = 'Copied';
      setTimeout(function () { button.textContent = 'Copy'; }, 1500);
    };
    try {
      navigator.clipboard.writeText(text).then(done, function () { say('Copying is blocked in this browser. Select the text and copy it instead.', 'warn'); });
    } catch (e) {
      say('Copying is blocked in this browser. Select the text and copy it instead.', 'warn');
    }
  }

  function renderSchema(schema) {
    if (!schema) {
      // The page is newer than the server it talks to: the server sent statistics without a schema.
      els.schema.appendChild(el('p', 'data-message data-message--warn', 'This server did not send a schema. It is probably running an older build: rebuild (npm run build) and restart it, then reload this page.'));
      return;
    }
    if (!schema.fields || !schema.fields.length) {
      els.schema.appendChild(el('p', 'data-empty', 'No fields to show.'));
      return;
    }
    els.schema.appendChild(el('p', 'data-note', U.formatCount(schema.fields.length) + ' fields, read from ' + U.formatCount(schema.records) + ' listings. Indented names are inside the field above them; [] marks the items of a list.'));
    els.schema.appendChild(schemaTable(schema.fields));

    els.schema.appendChild(rawSchemaBlock(schema.jsonSchema, 'opportunity.schema.json'));
  }

  function rawSchemaBlock(jsonSchema, fileName) {
    var text = JSON.stringify(jsonSchema, null, 2);
    var details = el('details', 'data-schema-raw');
    details.appendChild(el('summary', null, 'The JSON Schema document (' + U.formatBytes(text.length) + ')'));
    var actions = el('div', 'data-actions');
    var copy = el('button', 'btn btn-secondary', 'Copy');
    copy.type = 'button';
    copy.addEventListener('click', function () { copySchema(text, copy); });
    var save = el('button', 'btn btn-secondary', 'Save as ' + fileName);
    save.type = 'button';
    save.addEventListener('click', function () { saveSchema(text, fileName); });
    actions.appendChild(copy);
    actions.appendChild(save);
    details.appendChild(actions);
    var pre = el('pre', 'data-schema-json');
    pre.appendChild(el('code', null, text));
    pre.tabIndex = 0;
    details.appendChild(pre);
    return details;
  }

  /* ---------- the API's own schema of one full listing ---------- */

  function apiTypeText(f) {
    var text = f.types.length ? f.types.join(' | ') : 'any';
    return f.nullable ? text + ' (or null)' : text;
  }

  function apiSchemaTable(fields) {
    var box = el('div', 'data-table data-table--wide');
    var table = el('table', 'data-grid data-schema');
    var thead = el('thead');
    var head = el('tr');
    ['Field', 'Type', 'What the API says'].forEach(function (h) { head.appendChild(el('th', null, h)); });
    thead.appendChild(head);
    table.appendChild(thead);
    var body = el('tbody');
    fields.forEach(function (f) {
      var tr = el('tr');
      var depth = (f.path.match(/[.\[]/g) || []).length;
      var name = el('th', 'data-schema-path');
      name.scope = 'row';
      name.style.paddingLeft = (0.625 + Math.min(depth, 6) * 0.75) + 'rem';
      name.appendChild(el('code', null, f.path));
      tr.appendChild(name);
      tr.appendChild(el('td', null, apiTypeText(f)));
      var notes = el('td', 'data-schema-notes');
      if (f.description) notes.appendChild(el('div', null, f.description));
      if (f.notes.length) notes.appendChild(el('div', 'data-schema-extra', f.notes.join('; ')));
      tr.appendChild(notes);
      body.appendChild(tr);
    });
    table.appendChild(body);
    box.appendChild(table);
    return box;
  }

  function renderFullSchema() {
    if (fullSchemaState === 'loading') {
      els.schema.appendChild(el('p', 'data-empty', "Reading the API's published schema…"));
      return;
    }
    if (fullSchemaState === 'failed' || !fullSchema) {
      var box = el('div');
      box.appendChild(el('p', 'data-message data-message--warn', "The API's published schema could not be read just now. Please try again."));
      var retry = el('button', 'btn btn-secondary', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', loadFullSchema);
      box.appendChild(retry);
      els.schema.appendChild(box);
      return;
    }
    els.schema.appendChild(el('p', 'data-note', U.formatCount(fullSchema.fields.length) + ' fields' + (fullSchema.apiVersion ? ' (API version ' + fullSchema.apiVersion + ')' : '') + '. Read from ' + fullSchema.source + '. Indented names are inside the field above them; [] marks the items of a list.'));
    els.schema.appendChild(apiSchemaTable(fullSchema.fields));
    els.schema.appendChild(rawSchemaBlock(fullSchema.jsonSchema, 'listing.schema.json'));
  }

  function loadFullSchema() {
    fullSchemaState = 'loading';
    renderSchemaSection();
    api('/api/catalog/listing-schema')
      .then(function (data) {
        fullSchema = data;
        fullSchemaState = 'done';
      })
      .catch(function () {
        fullSchemaState = 'failed';
      })
      .then(renderSchemaSection);
  }

  var LEADS = {
    data: 'Worked out from the saved listings, so it shows what the data really contains, not only what the API promises: a field is "required" only if every listing had it, and the values listed are the ones seen. It covers the whole saved record, including attachments (the documents) and competitions (the application windows). The large form definitions were removed before saving, so they are not in this schema.',
    full: "The API's own published schema for one complete listing, as returned when a single listing is requested, including the application-form definitions that are removed from the saved copy. It says what the API promises, not what the data contains."
  };

  function renderSchemaSection() {
    clear(els.schema);
    els.schemaTabData.setAttribute('aria-pressed', schemaView === 'data' ? 'true' : 'false');
    els.schemaTabFull.setAttribute('aria-pressed', schemaView === 'full' ? 'true' : 'false');
    els.schemaLead.textContent = LEADS[schemaView];
    if (schemaView === 'full') {
      renderFullSchema();
      return;
    }
    var current = statsData;
    if (!current) {
      els.schema.appendChild(el('p', 'data-empty', 'The schema appears once a download has finished.'));
      return;
    }
    renderSchema(current.schema);
  }

  els.schemaTabData.addEventListener('click', function () {
    schemaView = 'data';
    renderSchemaSection();
  });
  els.schemaTabFull.addEventListener('click', function () {
    schemaView = 'full';
    if (!fullSchema && fullSchemaState !== 'loading') loadFullSchema();
    else renderSchemaSection();
  });

  /* ---------- documents ---------- */

  function documentsSection(s) {
    var d = s.documents;
    var box = el('div');
    box.appendChild(el('h3', 'data-h3', 'Documents attached to the listings'));
    box.appendChild(el('p', 'data-lead', "What the API lists on each listing. A listing with none may still have its notice on the agency's own site."));
    var tiles = el('div', 'data-tiles');
    tiles.appendChild(tile('Listings with documents', U.formatCount(d.withDocuments), U.percent(d.withDocuments, d.withList) + ' of ' + U.formatCount(d.withList)));
    tiles.appendChild(tile('Listings with none', U.formatCount(d.withList - d.withDocuments), U.percent(d.withList - d.withDocuments, d.withList) + ' of ' + U.formatCount(d.withList)));
    tiles.appendChild(tile('Documents in all', U.formatCount(d.totalDocuments)));
    tiles.appendChild(tile('Name mentions NOFO', U.formatCount(d.mentionsNofo), 'a file name or description says NOFO or “notice of funding”; the API gives no document type'));
    tiles.appendChild(tile('With an application window', U.formatCount(d.withCompetition)));
    box.appendChild(tiles);
    var grid = el('div', 'data-grid-2');
    grid.appendChild(barTable('Listings with documents, by status', d.withDocumentsByStatus, { label: U.statusLabel }));
    grid.appendChild(barTable('Documents by type (as the API declares it)', d.byDeclaredType, { label: U.documentTypeLabel, of: d.totalDocuments }));
    box.appendChild(grid);
    return box;
  }

  /* ---------- the listing table ---------- */

  var listingFilters = { hasDocuments: '', mentionsNofo: '', status: '', q: '' };

  function selectBox(label, key, options) {
    var wrap = el('label', 'data-filter');
    wrap.appendChild(el('span', null, label));
    var select = el('select');
    options.forEach(function (o) {
      var option = el('option', null, o[1]);
      option.value = o[0];
      select.appendChild(option);
    });
    select.value = listingFilters[key];
    select.addEventListener('change', function () {
      listingFilters[key] = select.value;
      loadListings(1);
    });
    wrap.appendChild(select);
    return wrap;
  }

  function filterBar() {
    var bar = el('div', 'data-filters');
    bar.appendChild(selectBox('Documents', 'hasDocuments', [['', 'Any'], ['yes', 'Has documents'], ['no', 'No documents']]));
    bar.appendChild(selectBox('Name mentions NOFO', 'mentionsNofo', [['', 'Any'], ['yes', 'Yes'], ['no', 'No']]));
    bar.appendChild(selectBox('Status', 'status', [['', 'Open and forecasted'], ['posted', 'Open (posted)'], ['forecasted', 'Forecasted']]));
    var wrap = el('label', 'data-filter');
    wrap.appendChild(el('span', null, 'Search title, number or agency'));
    var input = el('input');
    input.type = 'search';
    input.maxLength = 100;
    input.value = listingFilters.q;
    var timer = null;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        listingFilters.q = input.value;
        loadListings(1, true);
      }, 300);
    });
    wrap.appendChild(input);
    bar.appendChild(wrap);
    return bar;
  }

  /** One row's raw JSON, fetched only when it is opened, and written as text. */
  function rawJson(id) {
    var details = el('details', 'data-schema-raw');
    details.appendChild(el('summary', null, 'View raw JSON'));
    var holder = el('div');
    details.appendChild(holder);
    var loaded = false;
    details.addEventListener('toggle', function () {
      if (!details.open || loaded) return;
      loaded = true;
      holder.appendChild(el('p', 'data-empty', 'Reading the saved listing…'));
      api('/api/catalog/listing/' + encodeURIComponent(id))
        .then(function (record) {
          clear(holder);
          var text = JSON.stringify(record, null, 2);
          var actions = el('div', 'data-actions');
          var copy = el('button', 'btn btn-secondary', 'Copy');
          copy.type = 'button';
          copy.addEventListener('click', function () { copySchema(text, copy); });
          actions.appendChild(copy);
          holder.appendChild(actions);
          var pre = el('pre', 'data-schema-json');
          pre.appendChild(el('code', null, text));
          pre.tabIndex = 0;
          holder.appendChild(pre);
        })
        .catch(function () {
          loaded = false;
          clear(holder);
          holder.appendChild(el('p', 'data-message data-message--warn', 'The saved listing could not be read. Close this and open it again.'));
        });
    });
    return details;
  }

  function listingRow(row) {
    var tr = el('tr');
    var name = el('th');
    name.scope = 'row';
    name.appendChild(el('div', null, row.title || 'Untitled'));
    var meta = [row.number, row.agency].filter(Boolean).join(' · ');
    if (meta) name.appendChild(el('div', 'data-schema-extra', meta));
    name.appendChild(rawJson(row.id));
    tr.appendChild(name);
    tr.appendChild(el('td', null, U.statusLabel(row.status)));
    tr.appendChild(el('td', null, row.closeDate || '–'));
    var docs = el('td');
    docs.appendChild(el('div', row.documentCount ? '' : 'data-schema-partial', row.documentCount ? U.formatCount(row.documentCount) : 'None'));
    row.documentNames.forEach(function (n) { docs.appendChild(el('div', 'data-schema-extra', n)); });
    if (row.documentCount > row.documentNames.length) docs.appendChild(el('div', 'data-schema-extra', '… and ' + (row.documentCount - row.documentNames.length) + ' more'));
    tr.appendChild(docs);
    tr.appendChild(el('td', null, row.mentionsNofo ? 'Yes' : 'No'));
    tr.appendChild(el('td', null, row.hasCompetition ? 'Yes' : 'No'));
    return tr;
  }

  function renderListings(data) {
    clear(els.listings);
    if (!statsData || !data) {
      els.listings.appendChild(el('p', 'data-empty', 'The listings appear once a download has finished.'));
      return;
    }
    els.listings.appendChild(filterBar());
    els.listings.appendChild(el('p', 'data-note', U.formatCount(data.total) + ' of ' + U.formatCount(data.of) + ' saved listings match.'));
    if (!data.rows.length) {
      els.listings.appendChild(el('p', 'data-empty', 'No listing matches these filters.'));
      return;
    }
    var box = el('div', 'data-table data-table--wide');
    var table = el('table', 'data-grid');
    var thead = el('thead');
    var head = el('tr');
    ['Listing', 'Status', 'Closes', 'Documents', 'Name mentions NOFO', 'Application window'].forEach(function (h) { head.appendChild(el('th', null, h)); });
    thead.appendChild(head);
    table.appendChild(thead);
    var body = el('tbody');
    data.rows.forEach(function (row) { body.appendChild(listingRow(row)); });
    table.appendChild(body);
    box.appendChild(table);
    els.listings.appendChild(box);

    var pages = Math.max(1, Math.ceil(data.total / data.pageSize));
    if (pages > 1) {
      var pager = el('div', 'data-actions data-actions--page');
      var prev = el('button', 'btn btn-secondary', 'Previous');
      prev.type = 'button';
      prev.disabled = data.page <= 1;
      prev.addEventListener('click', function () { loadListings(data.page - 1); });
      var next = el('button', 'btn btn-secondary', 'Next');
      next.type = 'button';
      next.disabled = data.page >= pages;
      next.addEventListener('click', function () { loadListings(data.page + 1); });
      pager.appendChild(prev);
      pager.appendChild(el('span', 'data-note', 'Page ' + data.page + ' of ' + pages));
      pager.appendChild(next);
      els.listings.appendChild(pager);
    }
  }

  var listingsRequest = 0;
  /** keepFocus: the search box is being typed in, so focus is put back after the table is redrawn. */
  function loadListings(page, keepFocus) {
    var ticket = ++listingsRequest;
    if (!statsData) {
      renderListings(null);
      return Promise.resolve();
    }
    return api('/api/catalog/listings' + U.listingsQuery(listingFilters, page))
      .then(function (data) {
        if (ticket !== listingsRequest) return;
        renderListings(data);
        if (keepFocus) {
          var input = els.listings.querySelector('input[type="search"]');
          if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
          }
        }
      })
      .catch(function (error) { say(error.message, 'error'); });
  }

  /* ---------- start ---------- */

  renderSchemaSection();
  els.cancel.addEventListener('click', cancel);

  api('/api/catalog/status')
    .then(function (state) {
      status = state;
      wasRunning = U.anyRunning(status);
      renderCards();
      if (wasRunning) poll();
      return loadStats();
    })
    .catch(function (error) {
      say(error.message, 'error');
    });
})();
