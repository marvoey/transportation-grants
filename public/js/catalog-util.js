/**
 * Pure helpers for the Grants data page (no DOM access, so they can be unit-tested).
 * Exposes window.CatalogUtil. Nothing here builds HTML: callers render every string with textContent.
 */
(function (root) {
  'use strict';

  var UNITS = ['B', 'KB', 'MB', 'GB'];

  /** 437905610 -> "417.6 MB". Binary units, one decimal from KB up. */
  function formatBytes(value) {
    if (typeof value !== 'number' || !isFinite(value) || value < 0) return null;
    var n = value;
    var i = 0;
    while (n >= 1024 && i < UNITS.length - 1) {
      n /= 1024;
      i += 1;
    }
    return (i === 0 ? String(Math.round(n)) : n.toFixed(1)) + ' ' + UNITS[i];
  }

  function formatCount(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '–';
    return Math.round(value).toLocaleString('en-US');
  }

  /** count out of `of`, as a percentage: "72%", one decimal below 10%, "0%" for none, "–" when nothing to measure. */
  function percent(count, of) {
    if (typeof count !== 'number' || typeof of !== 'number' || of <= 0) return '–';
    var p = (count / of) * 100;
    if (p === 0) return '0%';
    if (p < 0.1) return '<0.1%';
    return (p < 10 ? p.toFixed(1) : String(Math.round(p))) + '%';
  }

  /** 0..100, for the width of a bar. */
  function barWidth(count, max) {
    if (typeof count !== 'number' || typeof max !== 'number' || max <= 0) return 0;
    return Math.max(0, Math.min(100, (count / max) * 100));
  }

  /** 25000000 -> "$25 million"; null for a missing value. */
  function formatMoney(value) {
    if (typeof value !== 'number' || !isFinite(value)) return null;
    var abs = Math.abs(value);
    if (abs >= 1e9) return '$' + trimZero((value / 1e9).toFixed(2)) + ' billion';
    if (abs >= 1e6) return '$' + trimZero((value / 1e6).toFixed(2)) + ' million';
    return '$' + Math.round(value).toLocaleString('en-US');
  }

  function trimZero(text) {
    return text.replace(/\.?0+$/, '');
  }

  /** "state_governments" -> "State governments". */
  function humanize(code) {
    if (typeof code !== 'string' || !code) return '–';
    var words = code.replace(/_/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  var STATUS_WORDS = { posted: 'Open (posted)', forecasted: 'Forecasted', closed: 'Closed', archived: 'Archived' };
  function statusLabel(status) {
    return STATUS_WORDS[status] || humanize(status);
  }

  function isRunning(state) {
    return !!(state && state.status === 'running');
  }

  /** Is the download running? */
  function anyRunning(status) {
    return !!(status && isRunning(status.job));
  }

  /** 0..1 for a progress bar, or null when the total is not known. */
  function progressFraction(state) {
    if (!state || typeof state.done !== 'number' || typeof state.total !== 'number' || state.total <= 0) return null;
    return Math.max(0, Math.min(1, state.done / state.total));
  }

  /** One plain line about how far a job is: "2 of 6 pages", "312 of 1,461 listings (21%)". */
  function progressText(state) {
    if (!state) return '';
    var fraction = progressFraction(state);
    var pct = fraction === null ? '' : ' (' + Math.round(fraction * 100) + '%)';
    if (state.unit === 'pages') {
      return state.total ? state.done + ' of ' + state.total + ' pages' + pct : state.done + ' pages so far';
    }
    if (state.unit === 'listings') {
      return state.total ? formatCount(state.done) + ' of ' + formatCount(state.total) + ' listings' + pct : formatCount(state.done) + ' listings so far';
    }
    return '';
  }

  var STATE_WORDS = { idle: 'Not downloaded', running: 'Downloading', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
  function stateLabel(status) {
    return STATE_WORDS[status] || humanize(status);
  }

  /** "2026-11-07T20:30:00.000Z" -> "7 Nov 2026, 20:30 UTC". */
  function formatWhen(iso) {
    if (typeof iso !== 'string') return null;
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var hh = ('0' + d.getUTCHours()).slice(-2);
    var mm = ('0' + d.getUTCMinutes()).slice(-2);
    return d.getUTCDate() + ' ' + months[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + hh + ':' + mm + ' UTC';
  }

  var TYPE_WORDS = {
    'application/pdf': 'PDF',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word (.docx)',
    'application/msword': 'Word (.doc)',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel (.xlsx)',
    'application/vnd.ms-excel': 'Excel (.xls)',
    'text/html': 'HTML page',
    'application/zip': 'Zip archive',
    'application/x-zip-compressed': 'Zip archive',
    'text/plain': 'Plain text',
    unknown: 'Type not given'
  };
  /** "application/pdf" -> "PDF". An unfamiliar type is shown as the API gave it. */
  function documentTypeLabel(mime) {
    if (typeof mime !== 'string' || !mime) return '–';
    return TYPE_WORDS[mime] || mime;
  }

  /** The query string for the listing table, from the filters on screen. Only known filters are sent. */
  function listingsQuery(filters, page) {
    var params = [];
    function add(key, value) {
      if (value) params.push(encodeURIComponent(key) + '=' + encodeURIComponent(value));
    }
    filters = filters || {};
    add('hasDocuments', filters.hasDocuments === 'yes' || filters.hasDocuments === 'no' ? filters.hasDocuments : '');
    add('mentionsNofo', filters.mentionsNofo === 'yes' || filters.mentionsNofo === 'no' ? filters.mentionsNofo : '');
    add('status', filters.status === 'posted' || filters.status === 'forecasted' ? filters.status : '');
    add('q', typeof filters.q === 'string' ? filters.q.trim().slice(0, 100) : '');
    add('page', page > 1 ? String(Math.floor(page)) : '');
    return params.length ? '?' + params.join('&') : '';
  }

  var api = {
    formatBytes: formatBytes,
    formatCount: formatCount,
    percent: percent,
    barWidth: barWidth,
    formatMoney: formatMoney,
    humanize: humanize,
    statusLabel: statusLabel,
    isRunning: isRunning,
    anyRunning: anyRunning,
    progressFraction: progressFraction,
    progressText: progressText,
    stateLabel: stateLabel,
    formatWhen: formatWhen,
    documentTypeLabel: documentTypeLabel,
    listingsQuery: listingsQuery
  };
  root.CatalogUtil = api;
})(typeof window !== 'undefined' ? window : globalThis);
