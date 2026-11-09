import { describe, expect, it } from 'vitest';
import { parseAgencyResponse, type AgencyRecord } from '../simpler/agencies.js';
import { AgencyDirectory, resolveAgency } from './agencies.js';

const A = (code: string, name: string, over: Partial<AgencyRecord> = {}): AgencyRecord => ({ code, name, topLevelCode: code.includes('-') ? code.split('-')[0] : null, hasOpenListings: true, ...over });

const LIST: AgencyRecord[] = [
  A('AAA', 'Department of Example'),
  A('AAA-FHX', 'AAA Federal Example Administration'),
  A('AAA-OLD', 'Old Example Office', { hasOpenListings: false }),
  A('BBB', 'Bureau of Samples'),
  A('BBB-ONE', 'Samples Energy Program'),
  A('CCC', 'Energy Commission'),
  A('DDD', 'Department of Energy Things'),
];

describe('matching an agency the applicant named to its filter code', () => {
  it('matches a code, a full name, the end of a sub-agency code, or a whole phrase inside a name', () => {
    expect(resolveAgency('aaa', LIST)).toEqual({ agency: { code: 'AAA', name: 'Department of Example', level: 'top' } });
    expect(resolveAgency('Department of Example', LIST)).toMatchObject({ agency: { code: 'AAA' } });
    expect(resolveAgency('FHX', LIST)).toEqual({ agency: { code: 'AAA-FHX', name: 'AAA Federal Example Administration', level: 'sub' } });
    expect(resolveAgency('Federal Example Administration', LIST)).toMatchObject({ agency: { code: 'AAA-FHX', level: 'sub' } });
  });

  it('refuses a name that fits several agencies instead of guessing', () => {
    const result = resolveAgency('Energy', LIST);
    expect(result).toEqual({ reason: '"Energy" matches 3 agencies' });
  });

  it('prefers the agency with open listings, then the top-level agency, when a name fits more than one', () => {
    expect(resolveAgency('Example', LIST)).toMatchObject({ agency: { code: 'AAA' } }); // not the one with no open listings, and the top level wins over its sub-agency
  });

  it('says why when nothing matches or there is no list', () => {
    expect(resolveAgency('Ministry of Nothing', LIST)).toEqual({ reason: 'no agency named "Ministry of Nothing" was found' });
    expect(resolveAgency('Department of Example', [])).toEqual({ reason: 'the agency list could not be loaded' });
    expect(resolveAgency('x', LIST)).toEqual({ reason: 'no agency name' });
  });
});

describe('the agency list from the API', () => {
  it('keeps real agencies, drops test agencies, and records which have open listings and which are sub-agencies', () => {
    const list = parseAgencyResponse({
      data: [
        { agency_code: 'AAA', agency_name: 'Department of Example', is_test_agency: false, opportunity_statuses: ['posted', 'closed'], top_level_agency: null },
        { agency_code: 'AAA-ONE', agency_name: 'One', is_test_agency: false, opportunity_statuses: [], top_level_agency: { agency_code: 'AAA' } },
        { agency_code: 'TEST', agency_name: 'Test Agency', is_test_agency: true, opportunity_statuses: ['posted'], top_level_agency: null },
        { nope: true },
      ],
    });
    expect(list).toEqual([
      { code: 'AAA', name: 'Department of Example', topLevelCode: null, hasOpenListings: true },
      { code: 'AAA-ONE', name: 'One', topLevelCode: 'AAA', hasOpenListings: false },
    ]);
  });

  it('rejects a response of the wrong shape', () => {
    expect(() => parseAgencyResponse({ nothing: [] })).toThrow(/agency list/);
  });
});

describe('AgencyDirectory', () => {
  it('asks once and keeps the list for a while', async () => {
    let calls = 0;
    let now = 0;
    const dir = new AgencyDirectory({ listAgencies: async () => (calls++, LIST) }, 1000, () => now);
    expect(await dir.all()).toBe(LIST);
    expect(await dir.all()).toBe(LIST);
    expect(calls).toBe(1);
    now = 2000;
    await dir.all();
    expect(calls).toBe(2);
  });

  it('returns an empty list on a failure and tries again next time', async () => {
    let calls = 0;
    const dir = new AgencyDirectory({ listAgencies: async () => { calls++; throw new Error('down'); } });
    expect(await dir.all()).toEqual([]);
    expect(await dir.all()).toEqual([]);
    expect(calls).toBe(2);
  });
});
