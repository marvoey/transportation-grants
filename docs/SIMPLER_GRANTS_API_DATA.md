# What Simpler.Grants.gov returns: structure and data

A reference for the data GrantFlow can get from the Simpler.Grants.gov API: every endpoint that returns opportunity data, every field, what the values really look like, and which fields GrantFlow uses today.

**How this was produced (7 Nov 2026).** Three sources, cross-checked:

1. The API's own OpenAPI document (`https://api.simpler.grants.gov/openapi.json`, title "Simpler Grants API", version `v0`, "in active development"). It defines the shapes and allowed values.
2. A live survey of **all 1,459 open (posted and forecasted) listings** through `POST /v1/opportunities/search`, to measure which fields are really filled in.
3. Live `GET /v1/opportunities/{id}` detail records for 24 listings (the Wildlife Crossings and BUILD programs, plus 22 spread across agencies and statuses), the full agency list (1,218 agencies), and one record from the CommonGrants endpoint.

Everything marked "measured" is a snapshot of that day, for **open and forecasted listings only**. Closed and archived listings (many thousands) were not surveyed. The counts will change daily; the structure is what to rely on.

## 1. The endpoints that return opportunity data

All of these take the key in an `X-API-Key` header (the OpenAPI document also lists a user token, `X-SGG-Token`, for the account endpoints). GrantFlow calls the ones marked "Yes".

| Endpoint | What it returns | Used by GrantFlow |
|---|---|---|
| `POST /v1/opportunities/search` | A page of opportunities (JSON), plus facet counts and paging information | Yes: Find grants (`src/nofo/simpler/search.ts`) |
| `GET /v1/opportunities/{opportunity_id}` | One opportunity, **the same fields as a search hit plus attachments and competitions** | Yes: ingestion (`src/nofo/simpler/source.ts`) |
| `POST /v1/agencies/search` | The agency list: code, name, parent, and which statuses it has | Yes: matching a named agency to its filter code (`src/nofo/discovery/agencies.ts`) |
| `GET /v1/opportunities/{legacy_opportunity_id}` | The same detail record, looked up by the old Grants.gov numeric ID | No |
| `POST /v1/extracts` | The list of the official **daily bulk files** (`opportunities_json`, `opportunities_csv`), each with a download path on `files.simpler.grants.gov` | No. An earlier version of the Grants data page used it; it was dropped because the daily file has no attachments (section 11) |
| `POST /v1/opportunities/search/csv` | The same search as a CSV export, up to 5,000 rows, fixed order (newest posted first) | No |
| `GET /common-grants/opportunities`, `POST /common-grants/opportunities/search`, `GET /common-grants/opportunities/{oppId}` | The same data in the open **CommonGrants** shape (section 6) | No |
| `GET /alpha/competitions/{id}`, `GET /alpha/forms/{id}`, `GET /v1/forms/` | Application competitions and the form definitions behind them (section 4) | No |

The other 60-odd endpoints are accounts, organizations, saved searches, API keys and applications. They are not opportunity data and mostly need a signed-in user.

## 2. The search response

`POST /v1/opportunities/search` returns one envelope:

```
{
  "data":            [ opportunity, ... ],       // one page of hits (section 2.1)
  "facet_counts":    { ... },                    // counts across the WHOLE result set (section 2.3)
  "pagination_info": { ... },                    // paging (section 2.4)
  "message":         "Success",
  "status_code":     200
}
```

### 2.1 One opportunity (a hit in `data`)

A search hit and the detail record share these fields. Types: `?` means the value can be `null`.

| Field | Type | Meaning | Measured (1,459 open listings) |
|---|---|---|---|
| `opportunity_id` | uuid | The ID used in URLs and by GrantFlow | always set |
| `opportunity_number` | string? | The official funding opportunity number (for example `FHWA-WCPP-26-002`). **Not** the same as the ID | always set; formats vary widely (`27-500`, `HRSA-27-072`, `G27AS00050`) |
| `legacy_opportunity_id` | integer? | The old Grants.gov numeric ID | always set |
| `opportunity_title` | string? | Title | always set; 29 titles have stray newlines or double spaces |
| `opportunity_status` | enum | `forecasted`, `posted`, `closed`, `archived` | 872 posted, 587 forecasted |
| `category` | enum? | `discretionary`, `mandatory`, `continuation`, `earmark`, `other` | 1,397 discretionary, 27 other, 25 mandatory, 10 earmark |
| `category_explanation` | string? | Why, when the category is `other` | 1% set |
| `agency_code` | string? | The agency or sub-agency that owns it, for example `DOT-FHWA` | always set; 155 distinct codes |
| `agency` | string? | **Deprecated**, identical to `agency_code` | always equal to `agency_code` |
| `agency_name` | string? | The agency name | always set; 16 have a trailing space |
| `top_level_agency_code` | string? | The parent department, for example `DOT` | always set; 25 distinct |
| `top_level_agency_name` | string? | The parent's name | always set |
| `opportunity_assistance_listings` | array | Assistance listing numbers (formerly CFDA) and program titles, section 2.2 | 1,458 of 1,459 have at least one; up to 41 |
| `purpose_statement` | string? | A brief purpose | **never filled (0%)** |
| `tagline` | string? | A short tagline | **never filled (0%)** |
| `summary` | object | The details, section 2.2 | always set |
| `created_at`, `updated_at` | date-time | When the record was created and last changed | always set |

`opportunity_assistance_listings[]` items have two fields: `assistance_listing_number` (a string such as `20.290`) and `program_title`.

### 2.2 The `summary` object

This is where most of the useful data is. It has **30 fields** in every record, in search hits and in the detail record alike (they were identical in all 23 listings compared).

**Money and size**

| Field | Type | Meaning | Filled |
|---|---|---|---|
| `award_ceiling` | integer? | The most one award can be, in US dollars | 50% |
| `award_floor` | integer? | The least one award can be | 41% |
| `estimated_total_program_funding` | integer? | The money available for the whole program | 53% |
| `expected_number_of_awards` | integer? | How many awards are expected | 55% |
| `is_cost_sharing` | boolean? | Whether matching funds are required | 100% (119 true, 1,340 false) |

**Dates** (all `YYYY-MM-DD`)

| Field | Meaning | Filled |
|---|---|---|
| `post_date` | When it was posted | 100% (2009-03-06 to 2026-11-06) |
| `close_date` | When applications close. **Posted listings only** | 56% overall; 94% of posted, 0% of forecasted |
| `close_date_description` | Free-text note about the close date | 15% |
| `archive_date` | When it will be archived | 54% |
| `fiscal_year` | Forecasted listings only | 40% overall: set on every forecasted listing, never on a posted one |
| `forecasted_post_date` | Forecasts only: when it is expected to be posted | 85% of forecasted |
| `forecasted_close_date` | Forecasts only: when it is expected to close | 88% of forecasted |
| `forecasted_award_date` | Forecasts only: when awards are planned | 83% of forecasted |
| `forecasted_project_start_date` | Forecasts only: when projects should start | 82% of forecasted |
| `forecasted_close_date_description` | Forecasts only: a note | 11% overall |

**Who can apply and what it funds**

| Field | Type | Meaning | Filled |
|---|---|---|---|
| `applicant_types` | array of enum | Who is eligible (17 values, section 5). One listing can have up to 16 | 100%. 567 listings list 15 types; 506 list exactly one |
| `applicant_eligibility_description` | string? | Plain-text eligibility explanation. Median 398 characters, up to 3,987 | 83% |
| `funding_categories` | array of enum | Topic categories (28 values) | 100%. 1,225 have exactly one |
| `funding_category_description` | string? | A note on the category | 6% |
| `funding_instruments` | array of enum | `grant`, `cooperative_agreement`, `procurement_contract`, `other` | 100% |

**Text and contacts**

| Field | Meaning | Filled |
|---|---|---|
| `summary_description` | The program description. Median 1,175 characters, up to 17,975. **Contains HTML** (section 7) | 100% |
| `additional_info_url` | A link for more information | 44% |
| `additional_info_url_description` | The link text | 43% |
| `agency_contact_description` | Free-text contact details (names, phones). Often a few words | 100% |
| `agency_email_address` | A contact email | 99% |
| `agency_email_address_description` | The email link text | 98% |

**Bookkeeping:** `is_forecast` (boolean, always set; true for the 587 forecasts), `version_number` (integer; 954 are version 1, the highest is 55), `created_at`, `updated_at`.

### 2.3 `facet_counts`

Counts across the **whole result set**, not just the returned page, so they show how a search would break down. Measured for "all open and forecasted":

| Facet | Shape | What it shows |
|---|---|---|
| `agency` | `{ "DOT-FHWA": 1, ... }` | Listings per agency or sub-agency code (155 entries) |
| `applicant_type` | `{ "state_governments": 834, ... }` | Per eligible applicant type (17). A listing counts once per type it lists |
| `funding_category` | `{ "transportation": 7, ... }` | Per category (25 of 28 have listings) |
| `funding_instrument` | `{ "grant": 922, ... }` | Per instrument |
| `is_cost_sharing` | `{ "true": 119, "false": 1340 }` | Keys are the strings "true" and "false" |
| `opportunity_status` | `{ "posted": 872, "forecasted": 587 }` | Per status |
| `post_date` | `{ "3": 31, "7": 52, "14": 99, "30": 197, "60": 310 }` | Cumulative: listings posted within the last N days |
| `close_date` | `{ "7": 44, "30": 175, "60": 239, "90": 333, "120": 373 }` | Cumulative: listings closing within the next N days |

This is the data behind the counts on the filter panel at simpler.grants.gov/search. GrantFlow reads the field loosely and does not use it yet.

### 2.4 `pagination_info`

`page_offset` (the page number, starting at 1, not a row offset), `page_size`, `sort_order` (what you sent), `total_pages`, `total_records`. A page can hold up to 5,000 hits, but a full page is large (about 4 KB per hit with long descriptions), and GrantFlow's client refuses a response over 5 MB, so it asks for at most 100.

**Sort fields** the API accepts (`order_by`): `relevancy`, `opportunity_id`, `opportunity_number`, `opportunity_title`, `post_date`, `close_date`, `agency_code`, `agency_name`, `top_level_agency_name`, `award_floor`, `award_ceiling`. Direction is `ascending` or `descending`.

### 2.5 The request, briefly

`query` (1-100 characters), `query_operator` (`AND` or `OR`), `filters`, `pagination`, and an optional `format` (`json` or `csv`) and `experimental.scoring_rule` (`default`, `expanded` or `agency`). The 14 filters are listed in `docs/FIND_GRANTS_HOW_THE_LIST_IS_BUILT.md`.

## 3. The detail response (`GET /v1/opportunities/{id}`)

The envelope is `{ "data": {...}, "message": "Success", "status_code": 200 }`. `data` is the opportunity of section 2.1 **plus two more arrays**:

### 3.1 `attachments[]`: the documents

The files listed on the opportunity (the NOFO, templates, FAQs, amendments). 30 attachments across the 24 sampled records; 12 of the 24 had at least one (11 of 13 posted, none of the forecasts).

| Field | Meaning |
|---|---|
| `opportunity_attachment_id` | uuid |
| `file_name` | The file name (shown only; GrantFlow generates its own storage names) |
| `file_description` | What it is, for example "Final FY 26 WCPP NOFO". Present on all 30 |
| `mime_type` | As declared. Seen: `application/pdf` (16), Word `.docx` (6), `text/html` (5, two with `;charset=UTF-8`), Excel `.xlsx` (2), a `.zip` (1) |
| `file_size_bytes` | 422 bytes to 797 KB in the sample |
| `download_path` | A full URL on `files.simpler.grants.gov` (all 30) |
| `created_at`, `updated_at` | When uploaded and changed |

The declared MIME type is not trusted by GrantFlow: ingestion detects the type from the file content.

### 3.2 `competitions[]`: the application windows

Each competition is one way to apply. 13 of the 24 sampled records had one (every posted listing in the sample that had one, no forecasts).

| Field | Meaning |
|---|---|
| `competition_id`, `opportunity_id` | uuids |
| `competition_title`, `public_competition_id` | Title and the public identifier (`FHWA-WCPP-26-002-128831`; sometimes null) |
| `opening_date`, `closing_date` | The application window. `closing_date` can differ from the opportunity's `close_date` |
| `grace_period` | Days after the closing date that applications are still accepted (0, 30, 35, 60 or null in the sample) |
| `has_open_date` | Whether today is inside the window (opening date through closing date plus grace period) |
| `is_open` | Whether it is open **on Simpler.Grants.gov**. False for all 13 sampled competitions, because all are legacy packages applied for through Grants.gov |
| `is_legacy_package` | True: an application package from Grants.gov (13 of 13) |
| `is_simpler_grants_enabled` | Whether applying on Simpler is enabled (false for 13 of 13) |
| `open_to_applicants` | `individual` and/or `organization` (all `organization` in the sample) |
| `contact_info` | Free-text contact block with line breaks |
| `opportunity_assistance_listing` | One assistance listing (number and program title) |
| `competition_instructions[]` | Instruction files: `competition_instruction_id`, `file_name`, `download_path`, dates. One PDF per competition in the sample |
| `competition_forms[]` | The forms to complete (below). **Empty in all 13 sampled competitions** |

**`competition_forms[]`** items are `{ is_required, form }`. `form` holds `form_id`, `form_name`, `short_form_name`, `form_version`, `form_type`, `agency_code`, `omb_number`, `legacy_form_id`, `sgg_version`, `is_deprecated`, a full **JSON Schema** of the form (`form_json_schema`), a UI layout (`form_ui_schema`), `form_rule_schema`, `json_to_xml_schema` and `form_instruction`. These are filled only for competitions that run on Simpler.Grants.gov itself. Known `form_type` values: SF424, SF424Short, SF424A, SF424B, SF424C, SF424D, SFLLL, ProjectNarrativeAttachment, BudgetNarrativeAttachment, OtherNarrativeAttachment, ProjectAbstractSummary, ProjectAbstract, CD511, SupplementaryNEHCoverSheet, GGLobbyingForm, EPAForm4700-4, EPAKeyContacts, KeyContacts, AttachmentForm, ProjectPerformanceSiteLocation.

A detail record is small: 4-8 KB in the sample.

## 4. The agency list (`POST /v1/agencies/search`)

One response of up to 5,000 agencies (1,218 exist, about 400 KB). Each item:

| Field | Meaning |
|---|---|
| `agency_code` | The code used in filters and in `agency_code` on opportunities. Top-level agencies are one word (`DOT`); sub-agencies are hyphenated, up to five levels (`DOD-AMC-ACCAPGADA`, `USDOJ-OJP-BJA`; a live call on 8 Nov 2026 found two five-level codes, 67 four-level, 291 three-level and 557 two-level) |
| `agency_name` | The name. Not unique, and not always tidy: the department code `DOT` is "Department of Transportation", but its child `DOT-DOT` is "DEPARTMENT OF TRANSPORTATION" and others are program codes |
| `agency_id` | uuid |
| `top_level_agency` | `null` for a top-level agency, otherwise the parent as `{ agency_code, agency_id, agency_name, is_test_agency }` |
| `opportunity_statuses` | Which statuses it has listings in. About 170 agencies have posted or forecasted listings now, so matching can prefer them |
| `is_test_agency` | True for test entries (GrantFlow leaves these out) |
| `created_at`, `updated_at` | |

## 5. The allowed values

**Status:** forecasted, posted, closed, archived.

**Category:** discretionary, mandatory, continuation, earmark, other.

**Funding instrument:** cooperative_agreement, grant, procurement_contract, other.

**Applicant types (17):** state_governments, county_governments, city_or_township_governments, special_district_governments, independent_school_districts, public_and_state_institutions_of_higher_education, private_institutions_of_higher_education, federally_recognized_native_american_tribal_governments, other_native_american_tribal_organizations, public_and_indian_housing_authorities, nonprofits_non_higher_education_with_501c3, nonprofits_non_higher_education_without_501c3, individuals, for_profit_organizations_other_than_small_businesses, small_businesses, other, unrestricted.

**Funding categories (28):** recovery_act, agriculture, arts, business_and_commerce, community_development, consumer_protection, disaster_prevention_and_relief, education, employment_labor_and_training, energy, environment, food_and_nutrition, health, housing, humanities, infrastructure_investment_and_jobs_act, information_and_statistics, income_security_and_social_services, law_justice_and_legal_services, natural_resources, opportunity_zone_benefits, regional_development, science_technology_and_other_research_and_development, transportation, affordable_care_act, other, energy_infrastructure_and_critical_mineral_and_materials, recreation_and_tourism.

**Competition applicants:** individual, organization.

## 6. The CommonGrants shape

`GET /common-grants/opportunities/{id}` returns the same opportunity in the open CommonGrants format, with different names and some structure added:

- `id`, `title`, `description`, `source` (the link), `createdAt`, `lastModifiedAt`.
- `status`: `{ value, customValue, description }`, with `value` such as `open` (not `posted`).
- `funding`: `{ minAwardAmount, maxAwardAmount, totalAmountAvailable, estimatedAwardCount, minAwardCount, maxAwardCount, details }`, where the amounts are `{ amount, currency }`.
- `keyDates`: `postDate` and `closeDate` as `{ date, time, name, eventType, description }`, plus `otherDates`.
- `customFields`: Simpler's own fields carried as `{ name, fieldType, schema, value, description }` entries: `additionalInfo`, `agency`, `assistanceListings`, `attachments`, `contactInfo`, `costSharing`, `federalFundingSource`, `federalOpportunityNumber`, `legacySerialId`.

It carries the same facts as the main endpoints. GrantFlow does not use it.

## 7. What the real data is like (cautions)

These come from the survey and matter for anything built on this data.

1. **`summary_description` is HTML, not plain text.** 1,050 of 1,459 (72%) contain tags (mostly `p`, `span`, `strong`, `li`, `a`, `br`, `ul`, `u`, `em`, plus some `div`, `td`, `tr`), and 668 contain HTML entities such as `&amp;` and `&nbsp;`. Never show it as raw text or insert it as HTML; strip or sanitize it first. GrantFlow's own matching reads the text without rendering it.
2. **Applicant type is weak evidence.** 461 listings (32%) list only `other` or `unrestricted`. 567 list 15 of the 17 types, which in practice means "everyone". Only 506 list exactly one type. A filter on one type therefore drops many right answers, which is why GrantFlow also admits `other` and `unrestricted`.
3. **Money fields are half empty, and sometimes zero.** Award ceiling is set on 50% of listings and floor on 41%. 60 listings have a ceiling of exactly 0, which means "not stated" more than "nothing". Values run from $1 to $1.3 billion (median $700,000). The ceiling was never below the floor.
4. **Dates need care.** 49 posted listings have no close date (rolling or open-ended). The latest close dates are placeholders: 70 listings close in 2030 or later and 47 of those after 2030, including `2099-01-01` and `2076-10-27` (the Grants data page counts the 47). Forecasts never have `close_date`; use `forecasted_close_date`. `fiscal_year` is set only on forecasts.
5. **Two fields are always empty:** `purpose_statement` and `tagline`. Use `summary_description`.
6. **Categories are coarse and skewed.** `health` is 837 of the category assignments and `science_technology_and_other_research_and_development` 302, while `transportation` is 7 and the Infrastructure Investment and Jobs Act 1. Most listings (1,225) have a single category, and 78 are `other`.
7. **Agency names are untidy.** 16 have trailing spaces, one email contains zero-width characters, program-level agency codes can be many levels deep, and a department can have several child entries with similar names. Compare codes, not names, and trim.
8. **Duplicates are real.** 29 listings repeat a title already seen (earlier or parallel editions), and the same program can reappear under a new `opportunity_id` each year. GrantFlow folds editions of one program into one entry.
9. **Search covers everything, not just your topic.** HHS owns 919 of the 1,459 open listings (63%), NSF 119, DOD 85, DOS 82, DOI 64. DOT has 11. A bare word such as "bridge" mostly matches research programs, so keyword search across all agencies needs extra signals (see the Find grants document).
10. **A hit has everything except documents.** The search hit already carries the full `summary`, so a detail call is only needed for `attachments` and `competitions`.
11. **Attachments are listed, not guaranteed.** About half of the sampled listings had none, and none of the forecasts did. Package coverage is therefore "what the API lists", never "complete".
12. **The API says it is in development.** It promises advance notice for breaking changes but adds and renames fields, which is why GrantFlow's schemas are strict about the fields it relies on and tolerant of the rest (`.passthrough()`).

## 8. What GrantFlow uses today

| Data | Where it is read | Used for |
|---|---|---|
| Search hit: ID, number, title, status, category, agency and top-level agency (code and name) | `mapSearchItem`, `src/nofo/simpler/search.ts` | The shortlist cards and ranking |
| `summary`: description, award floor and ceiling, program funding, number of awards, post, close and archive dates, cost sharing, applicant types, funding categories, instruments, additional info URL | `SimplerSearchSummarySchema`, `src/nofo/simpler/schemas.ts` | Ranking and the "watch out" lines |
| `purpose_statement`, `opportunity_assistance_listings` | The same | Ranking and the assistance listing filter |
| Detail: attachments and the opportunity fields | `SimplerOpportunitySchema` and `mapOpportunity`, `src/nofo/simpler/source.ts` | Ingestion of the official documents (`npm run nofo:ingest`) |
| Agency list | `parseAgencyResponse`, `src/nofo/simpler/agencies.ts` | Matching an agency the applicant names |

**Read but not used yet, or not read at all:**

- `facet_counts` (read loosely): would show how many listings each filter leaves, before searching.
- `applicant_eligibility_description` is kept on the ingested opportunity record (`src/nofo/simpler/source.ts`) but is not shown or searched in Find grants. It is the plain-text eligibility explanation and is filled on 83% of listings.
- `close_date_description`, `funding_category_description`, `agency_contact_description` and the email fields: could be shown as notes or contacts.
- The `forecasted_*` dates and `fiscal_year`: could tell the applicant when a forecast is expected to open.
- `competitions` (opening and closing dates, grace period, instruction PDFs, `is_open`): the closing date and grace period are the real application deadline for a Grants.gov package, and the instruction PDF is an official source GrantFlow does not yet ingest.
- `competition_forms` and the form JSON Schemas: empty for the Grants.gov packages seen, so nothing to use yet.
- `legacy_opportunity_id`: useful for linking to Grants.gov.

**One stale comment to fix.** `src/nofo/simpler/schemas.ts` says `fiscal_year` "is null in practice" in search results. It is set on every forecasted listing (587 of 587). It is null only on posted ones.

## 9. A trimmed example record

The Wildlife Crossings Pilot Program (`GET /v1/opportunities/41eb2492-6242-49f8-89ae-17d15c068be4`). Long text is cut and shown with its length.

```json
{
  "data": {
    "opportunity_id": "41eb2492-6242-49f8-89ae-17d15c068be4",
    "opportunity_number": "FHWA-WCPP-26-002",
    "legacy_opportunity_id": 364009,
    "opportunity_title": "Fiscal Year 2026 Wildlife Crossings Pilot Program",
    "opportunity_status": "posted",
    "category": "discretionary",
    "category_explanation": null,
    "agency": "DOT-FHWA",
    "agency_code": "DOT-FHWA",
    "agency_name": "DOT Federal Highway Administration ",
    "top_level_agency_code": "DOT",
    "top_level_agency_name": "Department of Transportation",
    "purpose_statement": null,
    "tagline": null,
    "opportunity_assistance_listings": [
      { "assistance_listing_number": "20.290", "program_title": "Wildlife Crossings Pilot Program" }
    ],
    "summary": {
      "summary_description": "The purpose of the WCPP is to provide funding to eligible entities for projects seeking to improve safety of t…[848 chars]",
      "applicant_eligibility_description": "…[1268 chars]",
      "applicant_types": ["city_or_township_governments", "other", "…6 in all"],
      "funding_categories": ["transportation"],
      "funding_instruments": ["grant"],
      "award_ceiling": 80000000,
      "award_floor": 0,
      "estimated_total_program_funding": null,
      "expected_number_of_awards": 8,
      "is_cost_sharing": true,
      "is_forecast": false,
      "post_date": "2026-09-30",
      "close_date": "2026-11-16",
      "close_date_description": "No Explanation",
      "archive_date": "2026-12-16",
      "fiscal_year": null,
      "forecasted_post_date": null,
      "forecasted_close_date": null,
      "forecasted_award_date": null,
      "forecasted_project_start_date": null,
      "forecasted_close_date_description": null,
      "additional_info_url": "https://www.grantsolutions.gov/gs/preaward/previewPublicAnnouncement.do?id=128831",
      "additional_info_url_description": "Fiscal Year 2026 Wildlife Crossings Pilot Program",
      "agency_contact_description": "Grants.gov Contact Center\nPhone Number: 1-800-518-4726\n…[178 chars]",
      "agency_email_address": "support@grants.gov",
      "agency_email_address_description": "Grants.gov Customer Support",
      "funding_category_description": null,
      "version_number": 1,
      "created_at": "2026-09-30T19:01:24+00:00",
      "updated_at": "2026-09-30T19:01:24+00:00"
    },
    "attachments": [
      {
        "opportunity_attachment_id": "700e33fa-537c-4ce9-ad26-e8aaf6313c7d",
        "file_name": "Final_WCPP_NOFO_HAD-260512-001.pdf",
        "file_description": "Final FY 26 WCPP NOFO",
        "mime_type": "application/pdf",
        "file_size_bytes": 796869,
        "download_path": "https://files.simpler.grants.gov/opportunities/41eb2492-…/attachments/700e33fa-…/Final_WCPP_NOFO_HAD-260512-001.pdf",
        "created_at": "2026-09-30T19:05:19+00:00",
        "updated_at": "2026-09-30T19:05:19+00:00"
      }
    ],
    "competitions": [
      {
        "competition_id": "4ee4f4c0-c0f4-410b-b717-d90c552586a6",
        "public_competition_id": "FHWA-WCPP-26-002-128831",
        "competition_title": "Fiscal Year 2026 Wildlife Crossings Pilot Program",
        "opening_date": "2026-09-30",
        "closing_date": "2026-11-16",
        "grace_period": null,
        "has_open_date": true,
        "is_open": false,
        "is_legacy_package": true,
        "is_simpler_grants_enabled": false,
        "open_to_applicants": ["organization"],
        "contact_info": "U.S. Department of Transportation\r\nFederal Highway Administration\r\n…",
        "opportunity_assistance_listing": { "assistance_listing_number": "20.290", "program_title": "Wildlife Crossings Pilot Program" },
        "competition_instructions": [
          { "competition_instruction_id": "20cfcdbb-…", "file_name": "PKG00294280.pdf", "download_path": "https://files.simpler.grants.gov/competitions/4ee4f4c0-…/instructions/20cfcdbb-…/PKG00294280.pdf" }
        ],
        "competition_forms": []
      }
    ],
    "created_at": "2026-09-30T19:01:24+00:00",
    "updated_at": "2026-09-30T19:11:26+00:00"
  },
  "message": "Success",
  "status_code": 200
}
```

(The record also has a second attachment, the application template. The example shows one of the two.)

## 10. How to re-check this

The Grants data page (`/data.html`, section 11) now does this from the browser. By hand:

- The shapes: read `https://api.simpler.grants.gov/openapi.json` (no key needed).
- The data: call the search endpoint with `filters.opportunity_status.one_of = ["posted", "forecasted"]` and walk the pages (150 per page keeps each response small), then count the fields that are non-null. The 24 detail records are small enough to fetch in one run with a second between calls.
- In GrantFlow, `src/nofo/simpler/client.ts` is the only code that sends the key, and only to the API host. A survey script should use it rather than curl, so the key is never printed.

## 11. The Grants data page (and why it no longer uses the daily file)

**What was surveyed, honestly.** The first survey (sections 2 to 9) covered the search hits of all 1,459 open and forecasted listings, 24 sampled detail records, the agency list and the OpenAPI document. It did not cover closed or archived listings or the documents of the other listings.

**Background: the official daily file.** `POST /v1/extracts` lists bulk files that Simpler.Grants.gov regenerates every morning (about 04:00 UTC). The newest `opportunities_json` is one JSON file, `{ "metadata": { "file_generated_at": ... }, "opportunities": [ ... ] }`, about 438 MB (417.6 MiB) holding **every status**: on 7 Nov 2026, 83,696 listings, of which 874 posted, 587 forecasted, 8,672 closed and 73,563 archived. The matching CSV is 248 MB. The file is on a public file host (`files.simpler.grants.gov`), so downloading it needs no key; the key is only used to list the files.


**Why the page does not use it.** The records in the daily file have the shape of a search hit and carry **no attachments and no competitions**, so they cannot show which listings have a NOFO attached. Only `GET /v1/opportunities/{id}` does. The page therefore saves the single-listing responses and no longer reads the daily file.

**The Grants data page** (`/data.html`, "Grants data" in the main navigation) downloads from the browser and shows measured statistics:

- *Finding the listings*: `POST /v1/opportunities/search` for posted and forecasted, 250 per page, sorted by post date, a second between pages (6 pages today). Only the IDs are kept.
- *Fetching each listing*: `GET /v1/opportunities/{id}`, one at a time with a wait between requests (`CATALOG_REQUEST_DELAY_MS`, default 1 second, so roughly 25 minutes for about 1,460 listings). Each response is saved as one JSON line, exactly as the API sent it except that `competitions[].competition_forms[].form.form_json_schema`, `form_ui_schema`, `form_rule_schema` and `json_to_xml_schema` are removed (they can be very large and are not shown on a Simpler.Grants.gov listing page). The manifest counts how many were removed. The documents themselves are not downloaded: `attachments[]` only lists them (name, description, declared type, size, link).
- A listing that cannot be fetched is skipped, counted and its ID kept (up to 50) in the manifest. The job stops without saving anything on a rate limit (HTTP 429 after the client's retries) or a missing key, and when more than 10% of the listings fail. A record over `CATALOG_MAX_RECORD_BYTES` (1 MiB) counts as failed, and a file over `CATALOG_MAX_BYTES` (256 MiB) fails the job. A failed or cancelled run never replaces the copy already saved.
- Saved under `data/catalog/listings/` (git-ignored): `open.jsonl` and `manifest.json`, one current copy, replaced only when a download finishes. It can be saved from the page. Folders `data/catalog/extract/` and `data/catalog/paging/` from the earlier version are no longer read and can be deleted.
- The shape of a listing: `src/nofo/catalog/schema.ts` infers a JSON Schema (draft 2020-12) and a field table from the saved listings: types, format (uuid, date, date-time, uri), which fields are always present, how often each is null, the values seen for short codes, and number ranges. "Required" means every listing had the field; values seen may not be all the values the API allows. It can be copied or saved as `opportunity.schema.json`. The daily file has 54 fields and a search hit 52 (the file adds top-level `created_at` and `updated_at`).
- A second tab shows the **full single listing** as the API itself publishes it: `src/nofo/catalog/api-schema.ts` fetches `/openapi.json` from the API host (public, no key, no redirects, 3 MB cap, cached for an hour), resolves every `$ref` and gives the response schema of `GET /v1/opportunities/{opportunity_id}` as one self-contained JSON Schema plus a field table with the API's own descriptions (112 fields on 7 Nov 2026, API version v0). Unlike the inferred schema it includes `attachments[]` and `competitions[]` (with `competition_instructions[]` and `competition_forms[]`). It states what the API promises, not what the data contains. Route: `GET /api/catalog/listing-schema`.
- Statistics (`src/nofo/catalog/stats.ts`) are the cautions in section 7, measured: counts with their denominators. They now include the documents: listings with at least one attachment (of the listings that have an attachments list), documents by declared type, listings with an application window, and listings with a file whose name or description mentions NOFO or "notice of funding". The last is a **name match**, not a document type, because the API has none (`NOFO_NAME` in `src/nofo/catalog/listings.ts`: "NOFO" as its own word, where digits, underscores and hyphens separate words, or the words "notice of funding"). A listing with no attachment may still have its notice on the agency's own site.
- *The listing table*: `GET /api/catalog/listings` (filters: has documents, name mentions NOFO, status, search words; 50 per page) and `GET /api/catalog/listing/{id}` (one saved record, shown as raw JSON). The ID is checked as a UUID and only compared with what is in the saved file; it never becomes a path.
- Limits, because the app has no login: one job at a time, a wait between starts (`CATALOG_MIN_INTERVAL_MS`, default 2 minutes), a wait between requests, the size caps above, and rate limits on the routes.
- Not included: closed and archived listings, the documents themselves, and the application-form definitions.
