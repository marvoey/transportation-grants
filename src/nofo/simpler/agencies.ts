import { z } from 'zod';
import { SimplerApiError } from './client.js';

/** The agency list request: one page large enough for every agency (1,218 exist). Shown on the Agencies page, so it lives here. */
export const AGENCY_LIST_PATH = '/v1/agencies/search';
export const AGENCY_LIST_BODY = {
  pagination: { page_offset: 1, page_size: 5000, sort_order: [{ order_by: 'agency_code', sort_direction: 'ascending' }] },
} as const;

/** One agency from POST /v1/agencies/search, reduced to what matching needs. */
export interface AgencyRecord {
  /** The code the opportunity search filters on: "XYZ" for a top-level agency, "XYZ-ABC" for a sub-agency. */
  code: string;
  name: string;
  /** null for a top-level agency; the parent's code for a sub-agency. */
  topLevelCode: string | null;
  /** True when it has at least one posted or forecasted opportunity right now. */
  hasOpenListings: boolean;
}

const AgencyItemSchema = z
  .object({
    agency_code: z.string().min(1),
    agency_name: z.string().min(1),
    is_test_agency: z.boolean().nullish(),
    opportunity_statuses: z.array(z.string()).nullish(),
    top_level_agency: z.object({ agency_code: z.string().min(1) }).passthrough().nullish(),
  })
  .passthrough();

const AgencyResponseSchema = z.object({ data: z.array(z.unknown()) }).passthrough();

/** Validates an agency list response. Test agencies are left out; items of an unexpected shape are skipped. */
export function parseAgencyResponse(json: unknown): AgencyRecord[] {
  const envelope = AgencyResponseSchema.safeParse(json);
  if (!envelope.success) throw new SimplerApiError('malformed_response', 'Simpler.Grants.gov agency list did not match the expected shape.');
  const out: AgencyRecord[] = [];
  for (const item of envelope.data.data) {
    const parsed = AgencyItemSchema.safeParse(item);
    if (!parsed.success || parsed.data.is_test_agency) continue;
    out.push({
      code: parsed.data.agency_code,
      name: parsed.data.agency_name.trim(),
      topLevelCode: parsed.data.top_level_agency?.agency_code ?? null,
      hasOpenListings: (parsed.data.opportunity_statuses ?? []).some((s) => s === 'posted' || s === 'forecasted'),
    });
  }
  return out;
}
