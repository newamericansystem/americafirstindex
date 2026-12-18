# Phase 1 — Step 9b: Bills and Lobbying on the Landing Page

## Goal

Add two sections to the personalized landing page (step 9):

1. **Bills** — relevant federal and state legislation: bills staff are tracking (with a short, plain-language
   summary and, optionally, the organization's position), and recent bills sponsored by the visitor's own members
   of Congress and state legislators.
2. **Lobbying** — for each of the visitor's members of Congress: lobbyist and lobbying-firm contributions reported
   under the Lobbying Disclosure Act (LD-203 reports), the organizations behind them, and the issues and bills those
   organizations reported lobbying on (LD-1/LD-2 reports).

Federal lobbying only. State lobbying disclosure differs by state and is in the parking lot.

## Prerequisites

- Step 9 complete.
- **HUMAN**: register an Open States API key (if not already done in step 9) → Key Vault `openstates-api-key`.
- **HUMAN**: register a Senate LDA API key → Key Vault `lda-api-key`. Before writing code, confirm the current LDA API
  base URL, authentication header, and rate limits from its documentation (historically `https://lda.senate.gov/api/v1/`
  with `Authorization: Token <key>`).

## Key design rules

1. **"Lobbied on" is not "supports".** LDA reports list issue codes, free-text issue descriptions, and bills an
   organization lobbied on. They do not say whether it supported or opposed anything. All UI copy says
   "reported lobbying on". Never infer or display a position for a lobbying organization.
2. **Contributions are matched, not given.** LD-203 items name a payee and honoree as free text. Matching them to a
   member of Congress is probabilistic; only show matches that are exact or approved by staff, and link every figure to
   the source filing.
3. **Do not use FEC individual-contributor data for outreach.** Federal law prohibits using names from FEC contributor
   records to solicit contributions or for commercial purposes. This step uses FEC data only to map members to their
   committee names.
4. Staff summaries and positions are editorial content (`draft`/`published`/`archived`, audited), like endorsements.

## Part A — Schema (`packages/db`)

```ts
export const bills = pgTable('bills', {
  id: text('id').primaryKey(),               // "us-119-hr-1234", "tx-89R-HB 5" (Open States identifier as published)
  jurisdiction: text('jurisdiction').notNull(),  // 'us' or a lowercase USPS state code
  session: text('session').notNull(),        // "119", "89R"
  identifier: text('identifier').notNull(),  // "H.R. 1234", "HB 5"
  title: text('title').notNull(),
  subjects: text('subjects').array(),
  latestActionText: text('latest_action_text'),
  latestActionDate: date('latest_action_date'),
  url: text('url'),                          // official page
  source: text('source').notNull(),          // 'congress' | 'openstates'
  sourceId: text('source_id'),               // Open States bill id ("ocd-bill/...")
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
  createdAt: ..., updatedAt: ...,
}, (t) => [index('bills_juris_action_idx').on(t.jurisdiction, t.latestActionDate)]);

export const billSponsors = pgTable('bill_sponsors', {
  billId: text('bill_id').notNull().references(() => bills.id, { onDelete: 'cascade' }),
  personKind: text('person_kind').notNull(), // 'member' (bioguideId) | 'state_legislator' (Open States id)
  personId: text('person_id').notNull(),
  role: text('role').notNull(),              // 'sponsor' | 'cosponsor'
}, (t) => [primaryKey({ columns: [t.billId, t.personKind, t.personId] }), index('bill_sponsors_person_idx').on(t.personKind, t.personId)]);

export const trackedBills = pgTable('tracked_bills', {
  id: uuid('id').primaryKey().defaultRandom(),
  billId: text('bill_id').notNull().references(() => bills.id),
  summary: text('summary').notNull(),        // staff-written, plain language
  position: text('position'),                // 'support' | 'oppose' | 'watching' | null — the organization's own position
  issueTags: text('issue_tags').array(),     // e.g. ['immigration', 'economy'] — same categories as ratings
  sortOrder: integer('sort_order').notNull().default(0),
  status: contentStatus('status').notNull().default('draft'),
  updatedBy: text('updated_by'),
  createdAt: ..., updatedAt: ...,
}, (t) => [uniqueIndex('tracked_bills_bill_uq').on(t.billId)]);
```

Migrate existing `member_bills` rows into `bills` + `bill_sponsors` and point the step 4
`/v1/members/:bioguideId/legislation` route at the new tables (same response shape); then drop `member_bills`.

LDA tables:

```ts
export const ldaRegistrants = pgTable('lda_registrants', { id: integer('id').primaryKey(), name: text('name').notNull(), ... });
export const ldaClients = pgTable('lda_clients', { id: integer('id').primaryKey(), name: text('name').notNull(), ... });

export const ldaActivities = pgTable('lda_activities', {     // one row per LD-2 lobbying activity
  id: uuid('id').primaryKey().defaultRandom(),
  filingUuid: text('filing_uuid').notNull(),
  registrantId: integer('registrant_id').notNull(),
  clientId: integer('client_id').notNull(),
  year: integer('year').notNull(), period: text('period').notNull(),
  issueCode: text('issue_code').notNull(),                  // "IMM", "TAX", ...
  description: text('description'),                         // free text as filed
  billIds: text('bill_ids').array(),                        // federal bill ids parsed from description ("H.R. 1234" → "us-119-hr-1234"), best effort
  filingUrl: text('filing_url').notNull(),
}, (t) => [index('lda_act_registrant_idx').on(t.registrantId, t.year), index('lda_act_client_idx').on(t.clientId, t.year)]);

export const ldaContributions = pgTable('lda_contributions', { // one row per LD-203 contribution item
  id: uuid('id').primaryKey().defaultRandom(),
  filingUuid: text('filing_uuid').notNull(),
  registrantId: integer('registrant_id'),
  contributorName: text('contributor_name').notNull(),      // the lobbyist or the registrant's PAC
  payeeName: text('payee_name'),
  honoreeName: text('honoree_name'),
  contributionType: text('contribution_type'),              // as filed (FECA, honorary, meeting expenses, ...)
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  date: date('date'),
  filingUrl: text('filing_url').notNull(),
  bioguideId: text('bioguide_id'),                          // matched member, or null
  matchMethod: text('match_method'),                        // 'committee_exact' | 'honoree_exact' | 'staff' | null
  matchStatus: text('match_status').notNull().default('unmatched'), // 'unmatched' | 'suggested' | 'approved' | 'rejected'
}, (t) => [index('lda_contrib_member_idx').on(t.bioguideId, t.matchStatus, t.date)]);

export const memberCommittees = pgTable('member_committees', { // FEC principal campaign committees and leadership PACs
  bioguideId: text('bioguide_id').notNull(), fecCommitteeId: text('fec_committee_id').notNull(),
  name: text('name').notNull(), normalizedName: text('normalized_name').notNull(),
}, (t) => [primaryKey({ columns: [t.bioguideId, t.fecCommitteeId] }), index('member_committees_norm_idx').on(t.normalizedName)]);
```

## Part B — Sync jobs (`apps/jobs`)

| Job | Schedule | Behavior |
|---|---|---|
| `syncStateBills` | daily 07:00 UTC | For each state, Open States `GET /bills?jurisdiction={st}&updated_since={last run}&include=sponsorships&per_page=20` (page through; respect the key's rate limit with a token bucket). Upsert `bills` and `bill_sponsors` for sponsors that match `state_legislators`. Retain bills from the current and previous session only. First run per state backfills the current session. Check Open States' bulk session downloads first; if available, use them for the backfill to save API calls |
| `syncMemberBills` | existing step 4 job | Writes to `bills`/`bill_sponsors`; also fetch cosponsored legislation (`/member/{id}/cosponsored-legislation`, latest 20) |
| `syncTrackedBills` | hourly | Refresh `bills` rows that are tracked (Congress.gov bill endpoint or Open States bill by id) |
| `syncMemberCommittees` | weekly | Map bioguide → FEC candidate IDs from the `unitedstates/congress-legislators` dataset (`legislators-current` file, CC0), then FEC API `GET /v1/candidate/{id}/committees/` (api.data.gov key — the Congress.gov key works) for principal campaign committees and leadership PACs |
| `syncLda` | daily 08:00 UTC | Fetch LD-2 filings and LD-203 contribution reports posted since the last run (filter by posting date). Upsert registrants, clients, activities, contributions. Parse federal bill references from activity descriptions with a conservative regex (`H.R.`, `S.`, `H.J.Res.`, … plus number; congress = the filing year's congress). Then run matching (below). Backfill the last two years on first run |

Contribution matching (pure function with unit tests):
1. Normalize names (uppercase, strip punctuation, collapse whitespace, remove suffixes like "INC", "COMMITTEE").
2. `payeeName` equals a `member_committees.normalizedName` → `committee_exact`, `approved`.
3. `honoreeName` equals a current member's normalized "First Last" or "Last, First" (with nickname variants from the
   members data) and the name is unique among current members → `honoree_exact`, `suggested`.
4. Everything else stays `unmatched`.
Only `approved` matches are shown publicly.

## Part C — API

| Route | Behavior |
|---|---|
| `GET /v1/legislation?state=TX&members=<bioguideIds>&legislators=<openStatesIds>` | `{ tracked: { federal: [...], state: [...] }, sponsored: { federal: [...], state: [...] } }` — published tracked bills for `us` and the state (with summary, position, latest action), then bills sponsored or cosponsored by the given people with action in the last 120 days (max 10 per person). Cache 10 minutes |
| `GET /v1/members/:bioguideId/lobbying?years=2` | `{ totals: { amount, filings }, byRegistrant: [{ registrant, amount, contributions: [...], issues: [{ code, label, descriptions: [...3 max], bills: [...] }] }], sources: [...filing URLs], disclaimer }` — approved matches only, top 10 registrants by amount. Cache 1 hour |
| Admin (Editor) `GET/POST/PATCH /v1/admin/tracked-bills`, `/publish`, `/archive` | Search bills by identifier or title (local table; if missing, fetch from Congress.gov / Open States and insert), write summary, position, tags. Audited, optimistic concurrency (step 6 conventions) |
| Admin (Editor) `GET /v1/admin/lda/matches?status=suggested` and `POST /v1/admin/lda/matches/:id` | Review suggested and unmatched contributions (approve, reject, or assign a member); audited |

LDA issue-code labels: add the official list (about 80 codes) to `packages/shared/src/ldaIssues.js`.

## Part D — Web

- Landing page "Bills" section (lazy-loaded when scrolled into view): tabs "Tracked by us" and "Sponsored by your
  representatives"; each item shows identifier, title, latest action and date, a link to the official page, and for
  tracked bills the staff summary and position badge.
- Landing page "Lobbying" section, per member of Congress (collapsed by default): total reported contributions over two
  years, top registrants with amounts, and under each registrant "Reported lobbying on: Immigration (IMM), Taxation
  (TAX) …" with bill links. Footer text: "Source: U.S. Senate Lobbying Disclosure Act filings (LD-203 and LD-2).
  Lobbying reports do not state whether an organization supports or opposes an issue." Each figure links to its filing.
- Admin pages: "Tracked bills" (list, search, edit form with Markdown summary) and "Lobbying matches" (review queue).

## Verification

- [x] Tests: name normalization and matching (exact committee, unique honoree, ambiguous honoree stays suggested,
      rejected never shown); bill-reference parsing; `/v1/legislation` ordering and limits; lobbying response shows only
      approved matches; tracked-bill publish requires a summary.
- [ ] Data checks in dev: ≥ 90% of current members have at least one FEC committee; spot-check five members' LD-203
      totals against the filings on the LDA website; spot-check five Texas legislators' sponsored bills on Open States.
- [x] Copy review: no UI string says a lobbying organization "supports" or "opposes" anything. (The only such words
      are in the required footer, which says reports do not state it; a component test checks the rest of the section.)
- [ ] **HUMAN**: the political-law review (step 12) covers tracked-bill positions and the lobbying presentation.

## Acceptance criteria

- [ ] The landing page shows tracked and sponsored federal and state bills for the visitor's representatives.
- [ ] Each member of Congress shows LDA-reported contributions (approved matches only) and the lobbied-on issues, with source links.
- [ ] Editors manage tracked bills and review lobbying matches in the admin panel.

## Implementation notes

- **LDA API** (checked 2026-12-18 against the OpenAPI document at `https://lda.gov/api/openapi/v1/`): lda.senate.gov
  was deprecated on 2026-01-09 and retired on 2026-07-31; the base URL is now `https://lda.gov/api/v1/`. Auth is
  `Authorization: Token <key>` (anonymous allowed). Limits: 120 requests/minute with a key, 15 without; 429 with
  `Retry-After`. Pages hold at most 25 results, and paging past page 1 needs a filter (`filing_dt_posted_after`).
  The job uses 100/minute and stops after 25 minutes; the two-year backfill (~8,000 requests) spans a few daily runs.
- **Amendments**: an LD-203 report marks earlier reports of the same filer (registrant, lobbyist), year and period as
  `superseded`; superseded items are never shown. An amendment that removes every item has no rows and does not
  supersede (rare; parking lot if it matters).
- **Open States**: session CSV downloads (from the jurisdiction's `legislative_sessions[].downloads`) load the current
  session when available, falling back to the API (20 bills a page). Defaults: 10 requests/minute and 450 per run
  (`OPENSTATES_REQUESTS_PER_MINUTE`, `OPENSTATES_MAX_REQUESTS`). "Current" is the latest regular session plus the
  special sessions after it; the previous regular session is kept and updated, not backfilled.
- **Schema additions** beyond the sketch: `bills.introduced_date` (the step 4 legislation route orders by it),
  `item_index`/`posted_at`/`filing_type` and unique `(filing_uuid, item_index)` on the LDA tables (idempotent
  re-syncs), `lda_contributions.superseded`/`reviewed_by`/`reviewed_at`, `member_committees.designation`,
  `members.nickname` (honoree variants), and `sync_cursors`.
- `member_bills` rollback: `packages/db/rollback/0013_migrate_member_bills.down.sql` (manual; delete after prod
  verification).

## Rollback

Sections are lazy-loaded and hidden when their endpoint fails or returns nothing. Disable the sync functions with
`AzureWebJobs.<name>.Disabled=true` app settings. Tables are additive (except the `member_bills` migration; keep its
down-migration until this step is verified in prod).
