# Phase 1 — Step 9: Personalized Landing Page — Regional Map, Representatives, State Legislators, Local Officials

## Goal

The site's home page (`/`) becomes the personalized landing page. A visitor who has given a location (anonymous,
remembered in the browser by step 7's `location.js`) or a signed-in user sees:

1. A **regional map** showing only the boundaries that contain their home — precinct, state house district, state
   senate district, congressional district — over a greyed-out U.S. basemap with no other district lines.
2. Everyone who represents them and how they're graded: U.S. House member, both U.S. senators, endorsed challengers,
   state senator and state representative, curated local officials, and upcoming election dates for their state
   (dates are added in step 10; bills and lobbying in step 9b; leave the slots ready).
3. An **Explore** button (and plain zooming out) that reveals the national map: click a district to see its member
   and endorsed candidate — everything the legacy map did, now on MapLibre GL. (The rating colors on the map were
   dropped after review as too distracting; a member's grade shows in their panel.)

Visitors without a location see the step 7 `LocationPrompt` as a prominent, non-blocking box over the national map.
Deep links and shared links (`/district/TX-23`, articles) never show a blocking prompt.

This step replaces the legacy canvas map and deletes the legacy geometry pipeline.

## Prerequisites

- Step 8 complete (users have resolved `cdKey`, `slduKey`, `sldlKey`, `countyKey`, `vtdKey`, `state`).
- Step 7 published `map.tiles` and `map.basemap` in dev and prod.

## Part A — State legislators (Open States / Plural Policy)

Data source: Open States publishes current legislators per state as CSV bulk files
(`https://data.openstates.org/people/current/{state}.csv`, lowercase USPS code). Before writing code, download one
(e.g. `tx.csv`), inspect the header row, and map the columns below — **confirm the actual column names** and adjust.
If bulk files are unavailable, use the Open States API v3 `GET https://v3.openstates.org/people?jurisdiction={state}&org_classification={upper|lower}&per_page=50`
with header `X-API-KEY` (store `openstates-api-key` in Key Vault; **HUMAN** registers for a key).

### Schema (`packages/db`)

```ts
export const stateLegislators = pgTable('state_legislators', {
  id: text('id').primaryKey(),                       // Open States person id, e.g. "ocd-person/..."
  state: char('state', { length: 2 }).notNull(),
  chamber: text('chamber').notNull(),                // 'upper' | 'lower' | 'legislature' (NE)
  district: text('district').notNull(),              // as published ("14", "Barnstable-1")
  boundaryKey: text('boundary_key'),                 // "TX-U-14" / "TX-L-121" — matched to boundaries.key
  name: text('name').notNull(),
  party: text('party'),
  email: text('email'),
  phone: text('phone'),                              // capitol voice
  districtPhone: text('district_phone'),
  imageUrl: text('image_url'),
  websiteUrl: text('website_url'),
  isCurrent: boolean('is_current').notNull().default(true),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: ..., updatedAt: ...,
}, (t) => [index('state_leg_boundary_idx').on(t.boundaryKey), index('state_leg_state_idx').on(t.state, t.chamber)]);
```

### Matching districts to boundaries

`boundaryKey` = `"{STATE}-{U|L}-{normalized district}"`, computed with the shared `boundaryKey()` helper from step 7
(strips leading zeros from numeric codes; Nebraska's unicameral chamber maps to `U`). Some states use names (New Hampshire, Vermont, Massachusetts) where
TIGER codes differ from Open States names; build `tools/boundaries/sld-name-map.mjs` that, per state, matches by
normalized name first, then by code, and writes unmatched pairs to a report. Store manual overrides in
`data/boundaries/sld-overrides.json` (`{ "NH-L-Hillsborough 37": "NH-L-1037", ... }`) and commit them. The sync job
applies overrides.

### Job

`syncStateLegislators` (timer `0 0 10 * * 1`, weekly on Mondays): for each state, download the CSV, upsert rows,
mark rows not seen as `isCurrent = false` (guard: skip retirement for a state if its file has < 50% of the previous row count),
compute `boundaryKey`, log unmatched districts. Also expose it in the jobs CLI for backfill.

## Part B — Local officials (curated)

There is no reliable free nationwide source, so local officials are entered by staff for the counties the
organization prioritizes.

```ts
export const localOfficials = pgTable('local_officials', {
  id: uuid('id').primaryKey().defaultRandom(),
  state: char('state', { length: 2 }).notNull(),
  countyKey: text('county_key'),                      // county GEOID; null = statewide office
  officeTitle: text('office_title').notNull(),        // "Sheriff", "County Judge", "School Board Trustee, Place 3"
  officeCategory: text('office_category'),            // 'county' | 'city' | 'school_board' | 'judicial' | 'statewide'
  name: text('name').notNull(),
  party: text('party'),
  termEnds: date('term_ends'),
  nextElectionDate: date('next_election_date'),
  websiteUrl: text('website_url'),
  imageUrl: text('image_url'),                        // via media service
  notes: text('notes'),
  sortOrder: integer('sort_order').notNull().default(0),
  status: contentStatus('status').notNull().default('draft'),
  updatedBy: text('updated_by'),
  createdAt: ..., updatedAt: ...,
}, (t) => [index('local_officials_county_idx').on(t.countyKey, t.status), index('local_officials_state_idx').on(t.state, t.status)]);
```

Statewide offices (governor, lieutenant governor, attorney general, secretary of state) also live here with `countyKey = null`
and `officeCategory = 'statewide'`.

Admin (Editor role):
- CRUD routes `/v1/admin/local-officials` (list with `state`/`countyKey` filters, create, patch, publish, archive, photo upload)
  following the step 6 conventions (audit, optimistic concurrency).
- `POST /v1/admin/local-officials/import` — CSV with columns `state,county_fips,office_title,office_category,name,party,term_ends,next_election_date,website_url`
  → preview + create drafts; reuse the step 6 import UI pattern.
- Admin UI page "Local officials": filter by state → county (county list from `boundaries` type `county`), table, edit form, CSV import.

## Part C — "My District" API

`GET /v1/my-district` — for a signed-in user, uses their stored keys. Anonymous visitors pass the keys saved by
`location.js`: `GET /v1/my-district?state=TX&cd=TX-37&sldu=TX-U-14&sldl=TX-L-49&county=48453&vtd=TX-V-48453-101`
(`state` required, others optional). Every key is validated against `boundaries` (400 `unknown_boundary`). Trusting
client-sent keys is safe here because the response contains only public data. Anonymous responses are cacheable for
10 minutes; signed-in responses `private, no-store`.

Response:

```json
{
  "location": { "zip": "78701", "state": "TX", "stateName": "Texas", "precision": "address",
                "districts": { "cd": {"key":"TX-37","name":"...","vintage":"..."}, "sldu": {...}, "sldl": {...},
                               "county": {...}, "vtd": {...} } },
  "federal": {
    "house": { "member": { ...member summary... }, "rating": { "final": 0.42, "bucket": "red", "periodLabel": "...", "history": [ ... ] },
               "endorsement": { ...published endorsement for this cdKey or null... } },
    "senate": [ { "member": {...}, "rating": null, "endorsement": null }, { ... } ]
  },
  "state": {
    "upper": { "legislator": { ... } | null },
    "lower": { "legislator": { ... } | null },
    "endorsements": [ ...published endorsements with office_level state_senate/state_house/governor/statewide matching the user's districts or state... ]
  },
  "local": { "officials": [ ...published local officials for the county, then statewide... ] },
  "elections": [],          // filled in step 10
  "notices": []             // filled in step 11 (targeted notifications)
}
```

Bills and lobbying are separate, lazily loaded endpoints (step 9b) so this response stays fast.

Rules:
- Senate ratings: there is no Senate ratings data yet; return `rating: null`. The ratings schema already supports
  `chamber = 'senate'` periods, so the admin can upload a Senate CSV later — make `importRatingsCsv` accept a
  `chamber` parameter now (Senate CSV uses `State` + `Member` columns instead of `District`; key rows by `bioguideId`
  resolved from member name + state, and report unmatched rows in the preview).
- Endorsements for state offices match on `officeLevel` + `state` + `district` (the admin picks the district from
  `GET /v1/boundaries?type=sldu|sldl&state=`). As with House seats (step 5), the incumbent is derived at read time
  (current `state_legislators` row for that `boundaryKey`) and never stored on the endorsement.
- Build the response with as few queries as possible (one per section); target p95 < 300 ms.

## Part D — Map (MapLibre GL + PMTiles)

Add dependencies `maplibre-gl`, `pmtiles`, and `@protomaps/basemaps` to `apps/web` (step 0, "Map rendering"). A street
basemap and zoom-dependent tile loading are required for precinct-level maps, which the legacy canvas renderer cannot do.
Lazy-load the map chunk so the rest of the page renders first.

`apps/web/src/components/map/AfiMap.jsx` — one map component used by the landing page and Explore mode:
- Register the PMTiles protocol (`maplibregl.addProtocol('pmtiles', new Protocol().tile)`).
- **Basemap**: source `pmtiles://<map.basemap.url>`, glyphs and sprite from `map.basemap`, layers from
  `@protomaps/basemaps` in its grayscale (or light) flavor with English labels — check the package README for the
  current API. Attribution control shows `map.basemap.attribution` and `map.tiles.attribution`.
  *Deviation (confirmed by the human 2026-12-18):* the map uses Protomaps' **dark** flavor, not grayscale or light.
  Dark is intended; keep it.
- **Personal mode** (the visitor has a location):
  - Fetch the visitor's own boundaries from `GET /v1/boundaries/:type/:key?v=<version>` (state, cd, sldu, sldl, vtd)
    as GeoJSON sources. Do **not** add the boundary tiles source yet, so only these shapes are downloaded.
  - Draw each level with a distinct, labeled outline (congressional: thick solid; state senate: dashed; state house:
    dotted; precinct: light fill + outline) and a legend that doubles as a level switcher. Selecting a level fits the
    map to that boundary's `bbox`. Default: fit the congressional district.
  - Dim everything outside the visitor's state with a mask polygon (world rectangle with the state shape as a hole),
    built client-side from the state GeoJSON. No other district lines are shown.
  - Precincts from the 2020 baseline show the note "Precinct boundaries as of 2020; your county may have changed them"
    (from `vintage`).
- **Explore mode**: entered by the "Explore the map" button (always visible, clearly labeled) or by zooming out
  more than 1.5 levels below the personal fit. On entry, add the `pmtiles://<map.tiles.url>` source and its layers:
  - `cd` fill colored by the current House rating using `feature-state` keyed by `key` (ratings from
    `/v1/ratings/house`, same buckets as `finalColorBucket`), with hover and selected outlines.
  - A layer selector: Congress (default), State Senate, State House, Counties, Precincts (precincts appear at zoom ≥ 9;
    below that show "Zoom in to see precincts").
  - Clicking a congressional district opens the existing member panel (`CandidateView`) or endorsed panel
    (`EndorsedView`); clicking other layers shows name plus representative (state legislators from Part A).
  - The endorsed-candidate carousel keeps working: selecting a card flies to its district.
  - "Back to my area" returns to personal mode.
  Alaska and Hawaii render in place (Web Mercator); the initial national view fits the contiguous U.S. Insets are backlog.
- **No location**: national Explore view with the `LocationPrompt` card overlaid (non-blocking; can be dismissed).
- Mobile: map on top at ~55% of the viewport height, content below; touch gestures via MapLibre defaults;
  `cooperativeGestures` on small screens so page scrolling isn't captured.

CSP (`staticwebapp.config.json`, still report-only): add `worker-src blob:` and `child-src blob:` (MapLibre workers),
add `https://*.blob.core.windows.net` to `connect-src`, keep `img-src` as is.
State legislators' photos (Open States links to each legislature's site, some 1920 px wide) are copied daily into the
`media` container as 240×300 JPEG thumbnails by the jobs app's `syncLegislatorPhotos`, and the API serves only those,
so `img-src` needs no state sites and pages load ~15 KB photos.

## Part E — Landing page and routes

- `/` → `HomePage` (replaces `EndorsedMap` as the route component):
  - With a location (signed-in user's stored keys, else `getSavedLocation()`): map in personal mode, then sections in
    order: "Your U.S. Representative" (reuse `CandidateView` styling: photo, party, district, grade badge with the
    existing color buckets, recent legislation list, `tel:` call button, official website), endorsed challenger side by side
    when present (reuse `EndorsedView` layout), "Your Senators", "Your State Legislators", "Your Precinct" (name, county,
    vintage note), "Local Officials" (only when data exists, with a "Know your local officials? Tell us" mailto link),
    "Upcoming Elections" (placeholder until step 10), "Bills and Lobbying" (placeholder until step 9b).
  - Header shows the resolved place ("Travis County · TX-37") with a "Change location" link (`clearLocation()`).
  - Signed out: a "Get updates for your district — Join" call to action linking to `/join` (step 8 prefills from the
    saved location and token).
  - Without a location: hero text from `home.hero` (step 11 makes it editable), the `LocationPrompt` card, and the
    national Explore map with the carousel — functionally the legacy page.
- `/district/:key` (e.g. `/district/TX-23`, `/district/TX-U-14`) → Explore mode zoomed to that boundary with its
  panel open. Replaces the old `?district=` idea; shareable and never shows a blocking prompt.
- `/my-district` → redirect to `/`.
- Grade history: small inline SVG sparkline of `final` across periods (no chart library).
- Banner when `needsReconfirm` or the saved location's version is stale: "District maps changed. Please confirm your location."
- Feature flag: with `myDistrict` **off** (prod until launch), `/` renders the no-location variant without the
  `LocationPrompt` — equivalent to the legacy map, so prod keeps the existing functionality.
- Responsive layout; matches the existing visual design (colors, fonts in `global.css`); minimum 16 px body text and
  large tap targets (older visitors are a primary audience).

## Part F — Remove the legacy map pipeline

- [x] Delete `apps/web/src/pages/EndorsedMap/EndorsedMap.jsx`'s canvas renderer (keep and move `CandidateView`,
      `EndorsedView`, `CandidateCarousel` under `components/`), `apps/web/src/data/loadGeo.js`, `apps/web/public/geo.json`,
      `apps/web/scripts/simplify-geo.js`, the `predev`/`prebuild`/`simplify` scripts, the `simplify-js` dependency, and
      `apps/web/geojson/` (`git rm`; the boundaries now come from `data/boundaries/sources.json`).
- [x] Remove the `/geo.json` route header from `staticwebapp.config.json`.
- [x] Remove the parking-lot entries in `docs/parking-lot.md` that this step resolves.

## Verification

- [x] Tests: `/v1/my-district` for signed-in user, anonymous keys (valid, unknown key 400), user with no state legislator
      match, endorsement present/absent, senators always two (or one plus vacancy).
- [x] Component tests: personal mode adds no tiles source until Explore; Explore adds it; `/district/:key` opens the panel.
- [x] Data checks in dev after the sync: ≥ 95% of `state_legislators` rows have a `boundaryKey` that exists in `boundaries`;
      the unmatched report is reviewed with the human and overrides committed. (99.1% matched. Massachusetts overrides
      committed; New Hampshire floterial and Maine tribal seats stay unmatched, recorded in `docs/parking-lot.md`.)
- [x] Manual: five locations in different states (including an at-large state, Nebraska, New Hampshire, and two Texas
      addresses) show correct officials and correct outlines at every level.
- [x] Manual: the browser Network tab in personal mode shows only basemap tiles and the visitor's boundary GeoJSON;
      boundary tiles load only after Explore or zooming out.
- [x] Manual: Explore mode reproduces the legacy map (without its rating colors): district click panels, carousel fly-to (screenshots
      of the full map, LA-6, TX-23 compared with the legacy map before deletion).
- [ ] Lighthouse mobile score ≥ 85 for performance and accessibility on `/` with and without a saved location in dev.

## Acceptance criteria

- [ ] `/` shows the visitor's regional map and their federal, state, precinct, and (where curated) local information, for
      both signed-in users and anonymous visitors with a saved location.
- [ ] Explore mode provides all legacy map functionality on MapLibre; the legacy canvas pipeline is deleted and the web
      build contains no geometry.
- [ ] State legislators sync weekly; local officials are managed by Editors in the admin panel.
- [ ] `/district/:key` deep links work for congressional and state legislative districts.

## Rollback

Revert the PR to restore the legacy map. Sync jobs and tables are additive. With `myDistrict` off, prod shows the
no-location national map.

