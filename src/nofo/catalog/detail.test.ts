import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SimplerApiError } from '../simpler/client.js';
import type { OpportunityDetailSource } from '../simpler/source.js';
import { DetailJobError, fetchListings, trimForms } from './detail.js';
import { CatalogCancelled } from './files.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'catalog-detail-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const record = (n: number, extra: Record<string, unknown> = {}) => ({ opportunity_id: uuid(n), opportunity_status: 'posted', attachments: [{ file_name: `n${n}.pdf` }], competitions: [], ...extra });
const noWait = async () => undefined;
const limits = { maxRecordBytes: 100_000, maxTotalBytes: 10_000_000, sleep: noWait, delayMs: 0 };

function source(fn: (id: string) => Promise<Record<string, unknown>>): OpportunityDetailSource {
  return { getRawOpportunity: fn };
}
const lines = async (path: string) => (await fs.readFile(path, 'utf-8')).trim().split('\n').map((l) => JSON.parse(l));

describe('trimForms', () => {
  const form = { form_id: 'f1', form_name: 'SF424', form_json_schema: { big: true }, form_ui_schema: [1], form_rule_schema: {}, json_to_xml_schema: {}, form_instruction: 'kept' };
  const withForms = record(1, { competitions: [{ competition_id: 'c1', competition_forms: [{ is_required: true, form }, { is_required: false, form: { form_id: 'f2' } }], competition_instructions: [{ file_name: 'a.pdf' }] }] });

  it('removes only the four form definitions and counts them, leaving everything else as it was', () => {
    const { record: out, trimmed } = trimForms(withForms);
    expect(trimmed).toBe(4);
    const forms = (out.competitions as any[])[0].competition_forms;
    expect(forms[0]).toEqual({ is_required: true, form: { form_id: 'f1', form_name: 'SF424', form_instruction: 'kept' } });
    expect(forms[1]).toEqual({ is_required: false, form: { form_id: 'f2' } });
    expect((out.competitions as any[])[0].competition_instructions).toEqual([{ file_name: 'a.pdf' }]);
    expect(out.attachments).toEqual(withForms.attachments);
  });

  it('does not change its input, and passes a record without competitions through', () => {
    const before = JSON.stringify(withForms);
    trimForms(withForms);
    expect(JSON.stringify(withForms)).toBe(before);
    const plain = record(2, { competitions: undefined });
    expect(trimForms(plain)).toEqual({ record: plain, trimmed: 0 });
  });

  it('copes with odd shapes inside competitions', () => {
    const odd = record(3, { competitions: [null, 'x', { competition_forms: 'nope' }, { competition_forms: [null, { form: 'y' }] }] });
    expect(trimForms(odd).trimmed).toBe(0);
  });
});

describe('fetchListings', () => {
  it('saves each listing as one line, in order, with the form definitions removed, and reports progress and waits', async () => {
    const dest = join(dir, 'open.jsonl');
    const waits: number[] = [];
    const progress: number[] = [];
    const withForm = record(2, { competitions: [{ competition_forms: [{ form: { form_id: 'f', form_json_schema: {} } }] }] });
    const result = await fetchListings(source(async (id) => (id === uuid(2) ? withForm : record(Number(id.slice(-12))))), [uuid(1), uuid(2), uuid(3)], dest, {
      ...limits,
      delayMs: 7,
      sleep: async (ms) => void waits.push(ms),
      onProgress: (done) => progress.push(done),
    });
    expect(result).toMatchObject({ kept: 3, failed: 0, formsTrimmed: 1 });
    expect(result.bytes).toBe((await fs.stat(dest)).size);
    const saved = await lines(dest);
    expect(saved.map((r) => r.opportunity_id)).toEqual([uuid(1), uuid(2), uuid(3)]);
    expect(JSON.stringify(saved[1])).not.toContain('form_json_schema');
    expect(waits).toEqual([7, 7]);
    expect(progress).toEqual([1, 2, 3]);
  });

  it('skips a listing that cannot be read, counts it and remembers its id', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => uuid(i + 1));
    const dest = join(dir, 'a');
    const result = await fetchListings(
      source(async (id) => {
        if (id === uuid(5)) throw new SimplerApiError('not_found', 'gone');
        if (id === uuid(6)) throw new SimplerApiError('malformed_response', 'odd');
        return record(Number(id.slice(-12)));
      }),
      ids,
      dest,
      limits
    );
    expect(result).toMatchObject({ kept: 28, failed: 2, failedIdsSample: [uuid(5), uuid(6)] });
    expect((await lines(dest)).map((r) => r.opportunity_id)).not.toContain(uuid(5));
  });

  it('counts a listing over the record limit as failed instead of saving it', async () => {
    const big = record(1, { attachments: [{ file_name: 'x'.repeat(500) }] });
    const dest = join(dir, 'a');
    const result = await fetchListings(source(async () => big), [uuid(1)], dest, { ...limits, maxRecordBytes: 200 });
    expect(result).toMatchObject({ kept: 0, failed: 1 });
  });

  it('fails and removes the partial file when too many listings fail', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => uuid(i + 1));
    const dest = join(dir, 'a');
    await expect(fetchListings(source(async () => { throw new SimplerApiError('server', 'x'); }), ids, dest, limits)).rejects.toMatchObject({ reason: 'too_many_failures' });
    await expect(fs.access(dest)).rejects.toThrow();
  });

  it('stops at once on a rate limit or a missing key, and removes the partial file', async () => {
    const dest = join(dir, 'a');
    let calls = 0;
    const limited = source(async () => {
      calls += 1;
      throw new SimplerApiError('rate_limited', 'slow down', 429);
    });
    await expect(fetchListings(limited, [uuid(1), uuid(2), uuid(3)], dest, limits)).rejects.toMatchObject({ kind: 'rate_limited' });
    expect(calls).toBe(1);
    await expect(fs.access(dest)).rejects.toThrow();
    await expect(fetchListings(source(async () => { throw new SimplerApiError('config', 'no key'); }), [uuid(1)], dest, limits)).rejects.toMatchObject({ kind: 'config' });
  });

  it('fails when the file would pass the total limit', async () => {
    const dest = join(dir, 'a');
    await expect(fetchListings(source(async (id) => record(Number(id.slice(-12)))), [uuid(1), uuid(2), uuid(3)], dest, { ...limits, maxTotalBytes: 250 })).rejects.toBeInstanceOf(DetailJobError);
    await expect(fs.access(dest)).rejects.toThrow();
  });

  it('is cancelled between requests and removes the partial file', async () => {
    const controller = new AbortController();
    const dest = join(dir, 'a');
    const run = fetchListings(
      source(async (id) => {
        controller.abort();
        return record(Number(id.slice(-12)));
      }),
      [uuid(1), uuid(2)],
      dest,
      { ...limits, signal: controller.signal }
    );
    await expect(run).rejects.toBeInstanceOf(CatalogCancelled);
    await expect(fs.access(dest)).rejects.toThrow();
  });
});
