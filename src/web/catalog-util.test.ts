import { readFileSync } from 'fs';
import { join } from 'path';
import vm from 'vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(join(process.cwd(), 'public/js/catalog-util.js'), 'utf-8');
const sandbox: Record<string, unknown> = {};
sandbox.window = sandbox;
vm.runInNewContext(source, sandbox);
const C = sandbox.CatalogUtil as any;

describe('formatBytes and formatCount', () => {
  it('writes sizes in plain units', () => {
    expect(C.formatBytes(0)).toBe('0 B');
    expect(C.formatBytes(1536)).toBe('1.5 KB');
    expect(C.formatBytes(437_905_610)).toBe('417.6 MB');
    expect(C.formatBytes(5 * 1024 ** 3)).toBe('5.0 GB');
    expect(C.formatBytes(null)).toBeNull();
    expect(C.formatBytes(-1)).toBeNull();
  });
  it('groups thousands and shows a dash for a missing count', () => {
    expect(C.formatCount(83696)).toBe('83,696');
    expect(C.formatCount(undefined)).toBe('–');
  });
});

describe('percent and barWidth', () => {
  it('rounds sensibly and never divides by zero', () => {
    expect(C.percent(1050, 1459)).toBe('72%');
    expect(C.percent(29, 1459)).toBe('2.0%');
    expect(C.percent(0, 10)).toBe('0%');
    expect(C.percent(1, 100000)).toBe('<0.1%');
    expect(C.percent(1, 0)).toBe('–');
    expect(C.barWidth(5, 10)).toBe(50);
    expect(C.barWidth(5, 0)).toBe(0);
    expect(C.barWidth(50, 10)).toBe(100);
  });
});

describe('labels', () => {
  it('turns codes into words', () => {
    expect(C.humanize('state_governments')).toBe('State governments');
    expect(C.humanize('')).toBe('–');
    expect(C.statusLabel('posted')).toBe('Open (posted)');
    expect(C.statusLabel('some_new_status')).toBe('Some new status');
    expect(C.stateLabel('running')).toBe('Downloading');
  });
  it('writes money in plain language', () => {
    expect(C.formatMoney(1_300_000_000)).toBe('$1.3 billion');
    expect(C.formatMoney(686_000)).toBe('$686,000');
    expect(C.formatMoney(2_500_000)).toBe('$2.5 million');
    expect(C.formatMoney(null)).toBeNull();
  });
});

describe('progress', () => {
  it('describes pages and listings, and a total that is not known', () => {
    expect(C.progressText({ unit: 'pages', done: 2, total: 6 })).toBe('2 of 6 pages (33%)');
    expect(C.progressText({ unit: 'pages', done: 2, total: null })).toBe('2 pages so far');
    expect(C.progressText({ unit: 'listings', done: 312, total: 1461 })).toBe('312 of 1,461 listings (21%)');
    expect(C.progressText({ unit: 'listings', done: 5, total: null })).toBe('5 listings so far');
    expect(C.progressFraction({ done: 5, total: 0 })).toBeNull();
    expect(C.progressFraction({ done: 50, total: 10 })).toBe(1);
  });
  it('knows when something is running', () => {
    expect(C.anyRunning({ job: { status: 'running' } })).toBe(true);
    expect(C.anyRunning({ job: { status: 'done' } })).toBe(false);
    expect(C.anyRunning(null)).toBe(false);
  });
});

describe('dates', () => {
  it('writes dates in UTC', () => {
    expect(C.formatWhen('2026-11-07T20:30:00.000Z')).toBe('7 Nov 2026, 20:30 UTC');
    expect(C.formatWhen('nope')).toBeNull();
  });
});

describe('documents', () => {
  it('names common document types and shows others as given', () => {
    expect(C.documentTypeLabel('application/pdf')).toBe('PDF');
    expect(C.documentTypeLabel('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('Word (.docx)');
    expect(C.documentTypeLabel('application/x-weird')).toBe('application/x-weird');
    expect(C.documentTypeLabel('unknown')).toBe('Type not given');
    expect(C.documentTypeLabel(null)).toBe('–');
  });
  it('builds the table query from known filters only, encoded', () => {
    expect(C.listingsQuery({}, 1)).toBe('');
    expect(C.listingsQuery({ hasDocuments: 'yes', status: 'posted', q: ' bridge & road ' }, 3)).toBe('?hasDocuments=yes&status=posted&q=bridge%20%26%20road&page=3');
    expect(C.listingsQuery({ hasDocuments: 'maybe', status: '../x', mentionsNofo: 'no' }, 1)).toBe('?mentionsNofo=no');
    expect(C.listingsQuery({ q: 'x'.repeat(300) }, 1).length).toBe('?q='.length + 100);
  });
});
