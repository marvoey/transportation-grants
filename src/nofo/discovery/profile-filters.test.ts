import { describe, expect, it } from 'vitest';
import type { AgencyRecord } from '../simpler/agencies.js';
import { profileLlm } from '../__fixtures__/discovery.js';
import { datesIn, daysIn, verifyFilters } from './profile-filters.js';
import { extractProfile, verifyWire } from './profile.js';

const NOW = new Date('2026-11-07T12:00:00Z');
const AGENCIES: AgencyRecord[] = [
  { code: 'AAA', name: 'Department of Example', topLevelCode: null, hasOpenListings: true },
  { code: 'AAA-FHX', name: 'AAA Federal Example Administration', topLevelCode: 'AAA', hasOpenListings: true },
];

const run = (wire: unknown, text: string, agencies: readonly AgencyRecord[] = AGENCIES) =>
  verifyFilters({ wire, quoteOk: (q) => text.toLowerCase().includes(q.toLowerCase()) && q.length >= 3, agencies, now: NOW });

const none = { present: false, quote: '' };
const base = {
  agencies: [],
  fundingInstruments: [],
  applicantTypes: [],
  fundingCategories: [],
  costSharing: { ...none, value: 'unknown' },
  postDate: { ...none, withinDays: 0, from: '', to: '' },
  closeDate: { ...none, withinDays: 0, from: '', to: '' },
  awardFloor: { ...none, min: 0, max: 0 },
  awardCeiling: { ...none, min: 0, max: 0 },
  totalProgramFunding: { ...none, min: 0, max: 0 },
  expectedAwards: { ...none, min: 0, max: 0 },
  assistanceListings: [],
};

describe('reading the days and dates in a quote', () => {
  it('turns days, weeks, months and number words into days', () => {
    expect(daysIn('closing in the next 90 days')).toEqual([90]);
    expect(daysIn('posted in the last two weeks')).toEqual([14]);
    expect(daysIn('within 3 months or a year')).toEqual([90, 365]);
    expect(daysIn('no numbers here')).toEqual([]);
  });

  it('finds written dates, with or without a year', () => {
    expect(datesIn('by March 1, 2027')).toEqual([{ y: 2027, m: 3, d: 1 }]);
    expect(datesIn('before 3/1/2027 or 2027-04-15')).toEqual(expect.arrayContaining([{ y: 2027, m: 3, d: 1 }, { y: 2027, m: 4, d: 15 }]));
    expect(datesIn('closing by Sept 30')).toEqual([{ y: 0, m: 9, d: 30 }]);
  });
});

describe('verifying the filters a model proposed', () => {
  it('keeps a filter only when its quote is in the applicant\'s words', () => {
    const text = 'We are a county looking for a grant.';
    const { filters, rejected } = run(
      { ...base, applicantTypes: [{ value: 'county_governments', quote: 'We are a county' }, { value: 'state_governments', quote: 'a state agency' }], fundingInstruments: [{ value: 'grant', quote: 'a grant' }] },
      text
    );
    expect(filters?.applicantTypes).toEqual([{ value: 'county_governments', quote: 'We are a county' }]);
    expect(filters?.fundingInstruments).toEqual([{ value: 'grant', quote: 'a grant' }]);
    expect(rejected).toContain('applicantType: no verbatim quote from the applicant');
  });

  it('refuses values the API does not accept, so nothing made up reaches a request', () => {
    const { filters } = run({ ...base, fundingCategories: [{ value: 'bridges', quote: 'bridges' }], fundingInstruments: [{ value: 'loan', quote: 'a loan' }] }, 'bridges and a loan');
    expect(filters).toBeUndefined();
  });

  it('keeps a funding instrument only if the quote mentions an award type', () => {
    const { filters, rejected } = run({ ...base, fundingInstruments: [{ value: 'grant', quote: 'our county' }] }, 'our county');
    expect(filters).toBeUndefined();
    expect(rejected).toContain('fundingInstrument: the quote does not mention it');
  });

  it('resolves a named agency to its code, and discards one that does not resolve or is not in the words', () => {
    const text = 'Please look at the Department of Example and the Ministry of Nothing.';
    const { filters, rejected } = run(
      { ...base, agencies: [{ name: 'Department of Example', quote: 'the Department of Example' }, { name: 'Ministry of Nothing', quote: 'the Ministry of Nothing' }, { name: 'Bureau of Invented', quote: 'look at the Department of Example' }] },
      text
    );
    expect(filters?.agencies).toEqual([{ value: { code: 'AAA', name: 'Department of Example', level: 'top' }, quote: 'the Department of Example' }]);
    expect(rejected).toEqual(expect.arrayContaining(['agency: no agency named "Ministry of Nothing" was found', "agency: the agency name is not in the applicant's words"]));
  });

  it('discards every agency, and says so, when the agency list could not be loaded', () => {
    const { filters, rejected } = run({ ...base, agencies: [{ name: 'Department of Example', quote: 'Department of Example' }] }, 'Department of Example', []);
    expect(filters).toBeUndefined();
    expect(rejected).toContain('agency: the agency list could not be loaded');
  });

  it('reads cost sharing only when the quote is about matching funds', () => {
    const text = 'We cannot provide a match. Our county is small.';
    expect(run({ ...base, costSharing: { present: true, value: 'not_required', quote: 'We cannot provide a match' } }, text).filters?.costSharing).toEqual({ value: false, quote: 'We cannot provide a match' });
    expect(run({ ...base, costSharing: { present: true, value: 'required', quote: 'Our county is small' } }, text).filters).toBeUndefined();
  });

  it('keeps a posted or closing window only when its number of days or dates are in the quote', () => {
    const text = 'Show grants posted in the last 30 days that close in the next 2 months, before March 1, 2027.';
    const { filters, rejected } = run(
      {
        ...base,
        postDate: { present: true, withinDays: 30, from: '', to: '', quote: 'posted in the last 30 days' },
        closeDate: { present: true, withinDays: 60, from: '', to: '2027-03-01', quote: 'close in the next 2 months, before March 1, 2027' },
      },
      text
    );
    expect(filters?.postDate).toEqual({ value: { withinDays: 30 }, quote: 'posted in the last 30 days' });
    expect(filters?.closeDate?.value).toEqual({ withinDays: 60, to: '2027-03-01' });
    expect(rejected).toEqual([]);

    const wrong = run({ ...base, postDate: { present: true, withinDays: 7, from: '', to: '2027-01-01', quote: 'posted in the last 30 days' } }, text);
    expect(wrong.filters).toBeUndefined();
    expect(wrong.rejected).toEqual(expect.arrayContaining(['postDate: the number of days is not in the quote', 'postDate: the to date is not in the quote']));
  });

  it('accepts a date written without a year only for this year or the next two', () => {
    const text = 'closing by September 30';
    expect(run({ ...base, closeDate: { present: true, withinDays: 0, from: '', to: '2027-09-30', quote: 'closing by September 30' } }, text).filters?.closeDate?.value).toEqual({ to: '2027-09-30' });
    expect(run({ ...base, closeDate: { present: true, withinDays: 0, from: '', to: '2035-09-30', quote: 'closing by September 30' } }, text).filters).toBeUndefined();
  });

  it('keeps an award or program-funding limit only when its number is in the quote', () => {
    const text = 'We want awards of at least $1 million, a program of $50 million, and at least 20 awards.';
    const { filters, rejected } = run(
      {
        ...base,
        awardFloor: { present: true, min: 1_000_000, max: 0, quote: 'awards of at least $1 million' },
        totalProgramFunding: { present: true, min: 50_000_000, max: 0, quote: 'a program of $50 million' },
        expectedAwards: { present: true, min: 20, max: 0, quote: 'at least 20 awards' },
        awardCeiling: { present: true, min: 0, max: 9_000_000, quote: 'awards of at least $1 million' },
      },
      text
    );
    expect(filters?.awardFloor?.value).toEqual({ min: 1_000_000 });
    expect(filters?.totalProgramFunding?.value).toEqual({ min: 50_000_000 });
    expect(filters?.expectedAwards?.value).toEqual({ min: 20 });
    expect(filters?.awardCeiling).toBeUndefined();
    expect(rejected).toContain('awardCeiling: the max number is not in the quote');
  });

  it('keeps an assistance listing number only if the number is in the quote', () => {
    const text = 'Programs under assistance listing 20.205 please.';
    expect(run({ ...base, assistanceListings: [{ value: '20.205', quote: 'assistance listing 20.205' }] }, text).filters?.assistanceListings).toEqual([{ value: '20.205', quote: 'assistance listing 20.205' }]);
    expect(run({ ...base, assistanceListings: [{ value: '20.999', quote: 'assistance listing 20.205' }] }, text).filters).toBeUndefined();
    expect(run({ ...base, assistanceListings: [{ value: 'twenty', quote: 'assistance listing 20.205' }] }, text).filters).toBeUndefined();
  });

  it('returns nothing, not an empty filters object, when no filter was named or the input is junk', () => {
    expect(run(base, 'anything').filters).toBeUndefined();
    expect(run(undefined, 'anything').filters).toBeUndefined();
    expect(run('nope', 'anything').filters).toBeUndefined();
  });
});

describe('filters in the whole profile', () => {
  const TEXT = 'Our county wants to replace a bridge. We need a grant from the Department of Example, closing in the next 90 days. We cannot provide a match.';
  const wire = {
    projectTypes: [{ type: 'bridge', quote: 'replace a bridge' }],
    applicantType: { present: true, value: 'county', quote: 'Our county' },
    terms: ['bridge'],
    filters: {
      ...base,
      agencies: [{ name: 'Department of Example', quote: 'the Department of Example' }],
      fundingInstruments: [{ value: 'grant', quote: 'a grant' }],
      closeDate: { present: true, withinDays: 90, from: '', to: '', quote: 'closing in the next 90 days' },
      costSharing: { present: true, value: 'not_required', quote: 'We cannot provide a match' },
    },
  };

  it('puts the verified filters in the profile, each with a quote that is in the applicant\'s own words', () => {
    const { profile } = verifyWire(wire, [TEXT], { agencies: AGENCIES, now: NOW });
    const f = profile.filters!;
    expect(f.agencies[0].value.code).toBe('AAA');
    expect(f.fundingInstruments[0].value).toBe('grant');
    expect(f.closeDate?.value).toEqual({ withinDays: 90 });
    expect(f.costSharing?.value).toBe(false);
    const quotes = [...f.agencies, ...f.fundingInstruments].map((x) => x.quote).concat(f.closeDate!.quote, f.costSharing!.quote);
    for (const quote of quotes) expect(TEXT).toContain(quote);
  });

  it('does not accept a quote that appears only in text the applicant did not write', () => {
    const { profile, rejected } = verifyWire(wire, ['Our county wants to replace a bridge.'], { agencies: AGENCIES, now: NOW });
    expect(profile.filters).toBeUndefined();
    expect(rejected.join(' ')).toMatch(/no verbatim quote from the applicant/);
  });

  it('loads the agency list only when the model named an agency', async () => {
    let loaded = 0;
    const agencies = async () => (loaded++, AGENCIES);
    const noAgency = profileLlm({ projectTypes: [{ type: 'bridge', quote: 'replace a bridge' }], terms: ['bridge'], filters: { ...base, fundingInstruments: [{ value: 'grant', quote: 'a grant' }] } });
    await extractProfile({ messages: [TEXT], llm: noAgency, agencies, now: NOW });
    expect(loaded).toBe(0);
    const named = profileLlm({ projectTypes: [{ type: 'bridge', quote: 'replace a bridge' }], terms: ['bridge'], filters: wire.filters });
    const result = await extractProfile({ messages: [TEXT], llm: named, agencies, now: NOW });
    expect(loaded).toBe(1);
    expect(result.profile.filters?.agencies[0].value.code).toBe('AAA');
  });

  it('keeps going, without the agency, if the agency list cannot be loaded', async () => {
    const named = profileLlm({ projectTypes: [{ type: 'bridge', quote: 'replace a bridge' }], terms: ['bridge'], filters: wire.filters });
    const result = await extractProfile({ messages: [TEXT], llm: named, agencies: async () => { throw new Error('down'); }, now: NOW });
    expect(result.profile.filters?.agencies).toEqual([]);
    expect(result.profile.filters?.fundingInstruments).toHaveLength(1);
    expect(result.rejected).toContain('agency: the agency list could not be loaded');
  });
});
