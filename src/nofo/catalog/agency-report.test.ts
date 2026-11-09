import { describe, expect, it } from 'vitest';
import { SimplerApiError } from '../simpler/client.js';
import { buildAgencyReport } from './agency-report.js';

const top = (code: string, name: string, statuses: string[] = []) => ({ agency_code: code, agency_name: name, agency_id: 'id-' + code, top_level_agency: null, opportunity_statuses: statuses, is_test_agency: false });
const sub = (code: string, name: string, parent: string, statuses: string[] = []) => ({
  agency_code: code,
  agency_name: name,
  agency_id: 'id-' + code,
  top_level_agency: { agency_code: parent, agency_id: 'id-' + parent, agency_name: 'x', is_test_agency: false },
  opportunity_statuses: statuses,
  is_test_agency: false,
});

const list = [
  top('DOT', 'Department of Transportation', ['posted', 'archived']),
  sub('DOT-FHWA', 'DOT Federal Highway Administration ', 'DOT', ['posted', 'forecasted']),
  sub('DOT-FTA', 'DOT Federal Transit Administration', 'DOT', ['archived']),
  sub('DOT-DOT', 'DEPARTMENT OF TRANSPORTATION', 'DOT', []),
  top('HHS', 'Department of Health and Human Services', ['posted']),
  sub('HHS-NIH-NCI', 'National Cancer  Institute', 'HHS', ['posted']),
  { ...top('TEST', 'Test agency'), is_test_agency: true },
  { agency_name: 'No code' },
];

describe('buildAgencyReport', () => {
  const report = buildAgencyReport({ data: list, pagination_info: { total_records: 8 } });

  it('counts what came back, what was left out and what is usable', () => {
    expect(report).toMatchObject({ returned: 8, unreadable: 1, testAgencies: 1, usable: 6, topLevel: 2, subAgencies: 4, apiTotalRecords: 8 });
  });

  it('counts agencies with open listings (posted or forecasted), not archived-only ones', () => {
    expect(report.withOpenListings).toBe(4); // DOT, DOT-FHWA, HHS, HHS-NIH-NCI (DOT-FTA is archived only, DOT-DOT has none)
    expect(report.topLevelWithOpenListings).toBe(2);
    expect(Object.fromEntries(report.statuses.map((r) => [r.key, r.count]))).toEqual({ posted: 4, archived: 2, forecasted: 1 });
  });

  it('shows how deep the codes go and which parents have the most sub-agencies', () => {
    expect(Object.fromEntries(report.depth.map((r) => [r.key, r.count]))).toEqual({ '1': 2, '2': 3, '3': 1 });
    expect(report.largestParents[0]).toEqual({ code: 'DOT', name: 'Department of Transportation', subAgencies: 3, subAgenciesWithOpenListings: 1, hasOpenListings: true });
    expect(report.largestParents[1]).toMatchObject({ code: 'HHS', subAgencies: 1 });
  });

  it('flags names that need care: stray spaces, all capitals, the same name on several agencies', () => {
    expect(report.names.withStraySpaces).toBe(2);
    expect(report.names.allCapitals).toBe(1);
    const shared = buildAgencyReport({ data: [top('A', 'Same Name'), top('B', 'same  name')] });
    expect(shared.names.sharedBySeveral).toBe(1);
  });

  it('lists the usable agencies by code, with the name trimmed, and leaves test agencies out', () => {
    expect(report.agencies.map((a) => a.code)).toEqual(['DOT', 'DOT-DOT', 'DOT-FHWA', 'DOT-FTA', 'HHS', 'HHS-NIH-NCI']);
    expect(report.agencies.find((a) => a.code === 'DOT-FHWA')).toEqual({ code: 'DOT-FHWA', name: 'DOT Federal Highway Administration', parent: 'DOT', statuses: ['posted', 'forecasted'], hasOpenListings: true });
  });

  it('returns a top-level and a sub-agency sample exactly as sent, with long text trimmed', () => {
    const long = buildAgencyReport({ data: [{ ...top('DOT', 'x'.repeat(500), ['posted']), extra_field: { nested: 'y'.repeat(500) } }, sub('DOT-A', 'A', 'DOT', ['posted'])] });
    expect(long.samples).toHaveLength(2);
    const first = long.samples[0] as Record<string, any>;
    expect(first.agency_code).toBe('DOT');
    expect(first.agency_name.length).toBe(201);
    expect(first.extra_field.nested.length).toBe(201);
    expect(first.top_level_agency).toBeNull();
    expect((long.samples[1] as any).top_level_agency.agency_code).toBe('DOT');
  });

  it('handles an empty list and rejects a response that is not a list', () => {
    expect(buildAgencyReport({ data: [] })).toMatchObject({ returned: 0, usable: 0, samples: [], apiTotalRecords: null });
    expect(() => buildAgencyReport({ nope: true })).toThrow(SimplerApiError);
    expect(() => buildAgencyReport(null)).toThrow(/expected shape/);
  });
});
