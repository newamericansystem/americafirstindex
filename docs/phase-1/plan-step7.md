# Phase 1 — Step 7: Boundaries in PostGIS, Location Lookup, and Published Map Tiles

## Goal

1. Load every boundary layer the landing page needs — states, U.S. House districts, state senate and state house
   districts, counties, and precincts (voting districts, "VTDs") — into PostGIS from one documented source manifest,
   normalized into one schema.
2. Resolve a visitor's location (zip code, street address, or device location) to every boundary that contains it.
3. Publish the boundaries as vector tiles (one PMTiles file) and a self-hosted street basemap (a second PMTiles file)
   to Blob Storage, for the regional map and "Explore" mode built in step 9.
4. Ship the reusable `LocationPrompt` web component and browser-side location memory used by steps 8 and 9.

The legacy national map (`apps/web/geojson/` → `public/geo.json`, custom canvas renderer) is **not changed** in this
step. Step 9 replaces it with the MapLibre map and deletes the legacy pipeline.

## Prerequisites

- Step 6 complete, including its follow-up PR (#13) merged and deployed.
- `AZURE_MAPS_KEY` present in Key Vault (created in step 2) and in local `apps/api/.env` for development; local
  `LOCATION_TOKEN_SECRET` in `apps/api/.env` (any random 32-byte base64 value).
- `.github/workflows/ops.yml` from step 5 (this step adds tasks to it).
- Docker available locally (tippecanoe and the `pmtiles` CLI run from containers), with at least 6 GB of memory
  assigned and about 20 GB of free disk for downloads in `data/raw/`.
- ~~**HUMAN**: confirm the states whose maps are newer than the TIGER vintage~~ Done: none for 2026 (Part A).
- **HUMAN**, before loading prod (Part A): review the agent's state-by-state precinct survey and confirm which
  current statewide files to load; decide the Texas fallback if Texas has no current statewide file.
- **HUMAN**, before Part G: two or three Texas addresses with districts and precinct checked by hand in official tools
  ([Who Represents Me](https://wrm.capitol.texas.gov/), the county's precinct lookup). Public buildings
  (courthouses, city halls) work well and avoid using anyone's home address. Every other state is checked
  automatically (Part G).

No new Azure resources or roles are needed: tiles go into the existing public `media` container, whose CORS rule already
allows `GET`/`HEAD` with all headers (PMTiles uses HTTP range requests) from `https://<DOMAIN>` and
`https://*.azurestaticapps.net`, and the GitHub identity already has Storage Blob Data Contributor.

## Key design rules

1. **One source of truth.** Every boundary, at every level, lives in the `boundaries` table. The lookup queries it
   directly; the single-boundary API route and the published tiles are generated from it. No second copy of geometry
   can drift.
2. **One source manifest, one schema.** `data/boundaries/sources.json` lists every input file (URL, pinned version or
   commit, SHA-256, license, field mapping). Inputs come in different formats; the loader normalizes all of them into
   the same columns. Raw files are downloaded and cached in `data/raw/` (gitignored), never committed. Boundary changes
   are reviewed in PRs as manifest diffs plus a local visual check.
3. **Boundary vintage must match the officeholders shown.** U.S. House members elected in November 2026 take office
   on January 3, 2027, and several states redrew congressional maps mid-decade. Load the districts that the members
   shown on the site were elected from. Where Census TIGER/Line has not yet published a state's current map, the
   manifest uses the state's official file for that state (TIGER is excluded for it). `verify` fails if any current
   member's district has no boundary.
4. **Privacy.** Never store or log street addresses or coordinates. Store only zip, resolved boundary keys, and lookup
   precision. The browser stores the same, never the address or coordinates.
5. **Precinct data has limits.** Census/DRA 2020 VTDs approximate 2020 precincts; many counties have redrawn
   precincts since. They are a nationwide baseline only. Every state with a usable current statewide precinct file
   (Part A survey) uses it instead; Texas is required. The UI labels precinct data with its vintage (step 9).

## Part A — Source manifest (`data/boundaries/sources.json`)

```json
{
  "layers": [
    { "id": "tiger-state-YYYY",  "type": "state",  "url": "https://www2.census.gov/geo/tiger/TIGERYYYY/STATE/tl_YYYY_us_state.zip",
      "license": "Public domain (U.S. Census Bureau)", "fields": { "code": "STUSPS", "name": "NAME" } },
    { "id": "tiger-cdNNN-YYYY",  "type": "cd",     "url": "https://www2.census.gov/geo/tiger/TIGERYYYY/CD/tl_YYYY_us_cdNNN.zip",
      "exceptStates": ["XX"], "fields": { "code": "CDNNNFP", "name": "NAMELSAD" } },
    { "id": "xx-cd-2026-official", "type": "cd", "state": "XX", "url": "<state redistricting office file>",
      "fields": { "code": "<field>", "name": null }, "note": "Mid-decade map not yet in TIGER" },
    { "id": "tiger-sldu-YYYY",   "type": "sldu",   "urlPattern": "https://www2.census.gov/geo/tiger/TIGERYYYY/SLDU/tl_YYYY_{FIPS}_sldu.zip",
      "fields": { "code": "SLDUST", "name": "NAMELSAD" } },
    { "id": "tiger-sldl-YYYY",   "type": "sldl",   "urlPattern": "https://www2.census.gov/geo/tiger/TIGERYYYY/SLDL/tl_YYYY_{FIPS}_sldl.zip",
      "fields": { "code": "SLDLST", "name": "NAMELSAD" } },
    { "id": "tiger-county-YYYY", "type": "county", "url": "https://www2.census.gov/geo/tiger/TIGERYYYY/COUNTY/tl_YYYY_us_county.zip",
      "fields": { "code": "GEOID", "name": "NAMELSAD" } },
    { "id": "dra-vtd-v07",       "type": "vtd",    "urlPattern": "<raw URL of 2020_VTD/{ST}/Geojson_{ST}.v07.zip at pinned commit <SHA>>",
      "exceptStates": ["TX"], "license": "CC BY-SA 4.0; may not be sold (dra2020/vtd_data)",
      "fields": { "geoid": "id", "name": "name" }, "dropProperties": ["datasets"] },
    { "id": "tx-vtd-current",    "type": "vtd",    "state": "TX", "url": "<Texas Legislative Council current VTD file>",
      "fields": { "county": "<county FIPS field>", "code": "<precinct field>", "name": null } }
  ],
  "checksums": { "<file name>": "<sha256>" },
  "zcta": { "url": "https://www2.census.gov/geo/tiger/TIGERYYYY/ZCTA520/tl_YYYY_us_zcta520.zip" }
}
```

- [ ] Fill in real values. List each TIGER directory to find the newest year and the newest congressional file
      (`cdNNN`). Compare per-state congressional district counts against the 435-seat apportionment.
- [ ] **Mid-decade maps.** For every state whose congressional or legislative map changed after the TIGER vintage,
      add an official-state entry and list the state in the TIGER entry's `exceptStates`. **HUMAN** confirmed
      (Dec 16, 2026) that no such state exists for the 2026 cycle:
  - 2026 TIGER/Line (released Oct 14, 2026) `cd120` contains the 2026-cycle congressional maps for all nine states
    that redrew (AL, CA, FL, LA, NC, OH, TN, TX, UT), and the 2026 `sldu`/`sldl` files contain the new legislative
    plans (MI, MN, MS upper; MN, MS lower). Sources: Census RDO pages for the
    [120th Congress](https://www.census.gov/programs-surveys/decennial-census/about/rdo/congressional-districts.120th_Congress.html)
    and [2026 state legislative districts](https://www.census.gov/programs-surveys/decennial-census/about/rdo/state-legislative-district.2026.html).
  - Missouri: Census regenerated the `cd120` shapefiles on Nov 10, 2026 to restore the 2022 map after the Supreme
    Court blocked the 2025 map. Use a download made on or after that date; the pinned checksum must come from it.
  - Court rulings that left the prior map in place for 2026 (no action needed; TIGER already reflects them):
    Virginia U.S. House (2021 map), Alabama State Senate (2021 map), Georgia (2023 remedial maps used in 2026).
  - Watch list for reloads after 2026: Louisiana District 2 (*Callais v. Landry*, W.D. La., still open), Maryland
    (Question 3 passed Nov 3, 2026; no map yet), Georgia (2021 plans return after 2026 absent a new injunction).
- [ ] **DRA VTDs.** Pin release `v07` (the newest release with polygons; `v08` has only adjacency graphs) and a
      commit SHA. Confirm the download URL works for the zips (they may be Git LFS objects served from
      `media.githubusercontent.com`). Drop the `datasets` property (election results and demographics) on load: it
      halves the size, and the site does not publish precinct-level partisan data.
- [ ] **Current precincts, every state.** Survey all 50 states and DC for a current statewide precinct file (state
      legislative council, secretary of state, or state GIS office; county-only sources do not qualify). Record the
      result in `data/boundaries/precinct-survey.md`, one row per state: source and URL (or "none found"), vintage,
      format, license or terms of use, and decision (`load` or `2020 baseline`). Load a state's file only if it is
      statewide, newer than 2020, covers every county, and its terms allow public display and derived tiles. Each
      loaded state gets a `<st>-vtd-current` entry and is added to `dra-vtd-v07.exceptStates`. **HUMAN** confirms the
      survey before prod is loaded.
- [ ] **Texas precincts.** Start the survey with the Texas Legislative Council's current VTD release (Capitol Data
      Portal, `data.capitol.texas.gov`). If no current statewide file is available, **HUMAN** decides between county
      files and the DRA 2020 baseline for Texas.
- [ ] Record licenses: Census files are public domain; DRA files are CC BY-SA 4.0 with a no-sale clause, so published
      derivatives (the boundary tiles) carry attribution and the same license (Part E).
- [ ] Add `data/raw/` to `.gitignore`.

## Part B — Schema (`packages/db`)

```ts
export const boundaryType = pgEnum('boundary_type', ['state', 'cd', 'sldu', 'sldl', 'county', 'vtd']);

export const boundaries = pgTable('boundaries', {
  id: serial('id').primaryKey(),
  type: boundaryType('type').notNull(),
  state: char('state', { length: 2 }).notNull(),
  key: text('key').notNull(),    // state: "TX"; cd: "TX-23"; sldu: "TX-U-14"; sldl: "TX-L-121"; county: "48453"; vtd: "TX-V-48453-101"
  code: text('code').notNull(),  // raw district/county/precinct code ("23", "14", "48453", "101")
  name: text('name').notNull(),  // "Texas's 23rd Congressional District", "State Senate District 14", "Travis County", "Precinct 101"
  county: char('county', { length: 5 }),  // county GEOID; vtd rows only
  source: text('source').notNull(),       // manifest layer id, e.g. "tiger-sldu-2026", "dra-vtd-v07"
  vintage: text('vintage').notNull(),     // human-readable, e.g. "2026 TIGER/Line", "2020 VTD (DRA v07)"
  // geometry column added in custom SQL: geom geometry(MultiPolygon, 4326) NOT NULL
  createdAt: ..., updatedAt: ...,
}, (t) => [uniqueIndex('boundaries_type_key_uq').on(t.type, t.key)]);
```

Custom SQL in the same migration:

```sql
ALTER TABLE boundaries ADD COLUMN geom geometry(MultiPolygon, 4326) NOT NULL;
CREATE INDEX boundaries_geom_gix ON boundaries USING GIST (geom);
CREATE INDEX boundaries_type_state_idx ON boundaries (type, state);
```

```ts
export const zipBoundaries = pgTable('zip_boundaries', {
  zip: char('zip', { length: 5 }).notNull(),
  type: boundaryType('type').notNull(),   // never 'vtd': a zip cannot resolve a precinct
  boundaryKey: text('boundary_key').notNull(),
  share: numeric('share', { precision: 5, scale: 4 }).notNull(), // fraction of the ZCTA's land area in this boundary
}, (t) => [primaryKey({ columns: [t.zip, t.type, t.boundaryKey] })]);

export const zipCodes = pgTable('zip_codes', {
  zip: char('zip', { length: 5 }).primaryKey(),
  state: char('state', { length: 2 }).notNull(),   // state containing most of the ZCTA
  // custom SQL: centroid geometry(Point, 4326), geom geometry(MultiPolygon, 4326) simplified (0.0005), GIST index on geom
});
```

`zip_codes.geom` lets device and address lookups report a zip (for prefilling sign-up and for the `zip_mismatch` check).

Boundary-set version: after any successful load, the loader writes site setting `boundaries.version` (public) =
first 12 hex characters of SHA-256 over the sorted `source` ids and checksums now loaded. Lookups, tiles, and
browser location memory carry this version.

Key normalization goes in `packages/shared/src/boundaries.js`: `boundaryKey(type, state, code, county?)` strips
leading zeros from numeric codes, keeps alphanumeric codes as-is (NH, VT, MA legislative districts), maps at-large
congressional `00`/`98` to `1`, and Nebraska's unicameral chamber to `sldu`.

## Part C — Loader tool (`tools/boundaries/`)

A Node CLI (`npm run boundaries -- <command>`) with `DATABASE_URL` from env. Commands:

| Command | Notes |
|---|---|
| `load --type <type> [--state XX]` | Reads manifest entries for the type, downloads to `data/raw/` (cached by file name), verifies the checksum (`--record-checksums` writes missing ones into the manifest for the PR), normalizes, and replaces all rows of that type (or that type and state) in one transaction |
| `load-all` | `load` for every type in order `state`, `cd`, `sldu`, `sldl`, `county`, `vtd` |
| `build-zips` | ZCTA crosswalk, see below |
| `publish-tiles` | Part E |
| `publish-basemap` | Part E |
| `verify` | Part G |

Implementation details:
- Read shapefiles with the `shapefile` package and zipped GeoJSON with a streaming JSON parser (DRA files are large).
  Insert in batches of 200 with
  `ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($geojson), 4326)), 3))`.
  TIGER files are NAD83 (EPSG:4269); treat as 4326 (sub-meter difference). Reproject other inputs that declare a
  different CRS (check `.prj` files; state files are often in State Plane) with `ST_Transform`.
- Skip TIGER codes `ZZZ`/`ZZ` (undefined areas, water). Skip missing per-state files gracefully (Nebraska has no SLDL;
  DC has no SLDU/SLDL).
- `build-zips`:
  1. Load ZCTA polygons into an unlogged `tmp_zcta(zip, geom)` with a GIST index.
  2. For each type except `vtd`, compute
     `share = ST_Area(ST_Intersection(z.geom, b.geom)::geography) / ST_Area(z.geom::geography)` for intersecting pairs,
     keep shares ≥ 0.005, insert into `zip_boundaries`. Process state by state to bound memory (prod Postgres is a
     Burstable B1ms with 2 GB RAM).
  3. Fill `zip_codes` with the centroid (`ST_PointOnSurface`), a simplified polygon, and the state with the largest share.
  4. Drop `tmp_zcta`.
- USPS zips and Census ZCTAs differ (PO-box-only zips have no ZCTA). Unknown zips fall back to "please enter your address".
- Where to run it: locally against the Docker database; in dev/prod through `ops.yml`. Add `task` choices
  `boundaries-load-all` (`load-all`, `build-zips`, `publish-tiles`, `verify`), `boundaries-load` (input `type`, optional
  `state`), `boundaries-publish-tiles`, `boundaries-publish-basemap`, and `boundaries-verify`. Set `timeout-minutes: 180`.
  No developer needs personal Postgres or Storage access.

Local development: `load-all`, `build-zips`, and `publish-tiles` accept `--states TX,WY` to load a subset (all of `state`
and `county`, other types only for those states). Add to `docs/phase-1/LOCAL_DEV.md`, after the member-data step:
`npm run boundaries -- load-all --states TX,WY && npm run boundaries -- build-zips --states TX,WY && npm run boundaries -- publish-tiles`
(once per database reset), and `publish-basemap --bbox <small area>` for a local basemap extract of a few hundred MB.

Expected size in PostGIS: well under 2 GB including indexes (about 175,000 precincts plus roughly 7,000 legislative
districts, 3,200 counties, and 33,000 ZCTAs). Dev and prod already have 32 GB and 64 GB of storage, so there is no cost change.

## Part D — Lookup service (`apps/api/src/services/lookup.ts`)

```ts
type Precision = 'address' | 'device' | 'zip' | 'user_selected';
type Level = 'state' | 'cd' | 'sldu' | 'sldl' | 'county' | 'vtd';
interface LookupResult {
  precision: Precision;
  zip: string | null;
  state: string | null;
  districts: Record<Level, Boundary | null>;        // vtd is always null for zip precision
  candidates: { cd: CandidateShare[]; sldu: CandidateShare[]; sldl: CandidateShare[] }; // zip precision only
  needsAddress: boolean;    // zip precision: true when cd is unresolved or the zip is unknown
  warnings: string[];       // 'zip_mismatch' when a geocoded address lies in a different zip
  version: string;          // boundaries.version at lookup time
  locationToken: string;    // see below
}
```

- `lookupByPoint(lon, lat)`: one query returning the containing boundary of each type, plus the containing ZCTA from
  `zip_codes.geom`.
- `lookupByZip(zip)`: read `zip_boundaries`; per type pick the top share; a type is **resolved** if its top share ≥ 0.98,
  otherwise null with candidates listed. `state` comes from `zip_codes`.
- `geocode(address)` (structured `{ line1, city?, state?, zip }`):
  1. Azure Maps Geocoding: `GET https://atlas.microsoft.com/geocode?api-version=2023-06-01&addressLine=...&locality=...&adminDistrict=...&postalCode=...&countryRegion=US&top=1`
     with header `subscription-key: AZURE_MAPS_KEY`. Accept only `confidence` `High`/`Medium` and an address-level match
     (`Address` or point-level result); take `geometry.coordinates` as `[lon, lat]`.
  2. Fallback (no result or Maps error): Census Geocoder `onelineaddress` (`benchmark=Public_AR_Current&format=json`),
     first `addressMatches[].coordinates` (`x` = lon, `y` = lat).
  3. Timeouts 5 s each. Never log the address (log only success/failure and provider).
- Device location: the browser sends coordinates; validate they fall inside a U.S. state boundary, else 422
  `outside_us`. Never log coordinates.
- `locationToken`: base64url(`{ k: districtKeys, p: precision, z: zip, v: version }`) + `.` + HMAC-SHA256 with
  `LOCATION_TOKEN_SECRET` (new Key Vault secret `location-token-secret`, created once by the infra workflow like
  `session-secret`; app setting on the API). No expiry; valid while `v` equals the current `boundaries.version`. Step 8's
  sign-up accepts it so a visitor who already resolved their address never has to type it again.

### API routes

| Route | Behavior |
|---|---|
| `GET /v1/lookup/zip/:zip` | `lookupByZip`; validate `^\d{5}$`; `Cache-Control: public, max-age=86400` |
| `POST /v1/lookup` | Body is one of `{ zip, selectedCdKey? }`, `{ address: { line1, city?, state?, zip } }` (each field ≤ 100 chars), `{ point: { lon, lat } }`. Rate limit 20/min and 200/day per IP for address and point bodies. `Cache-Control: no-store` |
| `GET /v1/boundaries?type=&state=&county=` | `[{ type, key, code, name, state }]` without geometry; cache 1 day. `type=vtd` requires `county`. Used by admin pickers (endorsements for House and state legislative seats; step 11 email audiences) |
| `GET /v1/boundaries/:type/:key?v=<version>` | Name, state, vintage, bbox, and simplified GeoJSON `ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, tol), 6)` with `tol` by type: state 0.01, cd/county 0.001, sldu/sldl 0.0005, vtd 0.00005. With a matching `v`: `Cache-Control: public, max-age=31536000, immutable`; otherwise 1 day. In-process LRU cache (500 entries). Used by step 9 to draw the visitor's own boundaries without loading tiles |

Each `Boundary` in responses: `{ type, key, name, state, vintage, bbox }`. For `cd`, also include the current House member
summary (name, party, bioguideId, final rating) by joining `members` and the current ratings period.

- [ ] Switch the step 6 admin district picker (`useMapDistricts` in `EndorsementEdit.jsx`) from `loadGeo()` to
      `GET /v1/boundaries?type=cd`, so admin no longer depends on the legacy map file. Alaska and Hawaii now appear.
- [ ] `staticwebapp.config.json`: change `permissions-policy` `geolocation=()` to `geolocation=(self)`.

## Part E — Publish tiles and basemap

### `publish-tiles` (boundaries)

1. Export each type from PostGIS to newline-delimited GeoJSON with properties `{ key, type, state, code, name }` only.
2. Run tippecanoe (Docker, pinned image tag) into one `boundaries.pmtiles` with one layer per type
   (`-L state:...`, `-L cd:...`, etc.), `--detect-shared-borders`, `--no-tiny-polygon-reduction`, and per-layer zoom
   ranges: `state` 0–10, `cd` 3–12, `county` 5–12, `sldu`/`sldl` 5–12, `vtd` 9–13 (MapLibre overzooms past 13). Never
   drop features: if tippecanoe reports oversized tiles, lower detail (`--simplification`) instead of dropping.
3. Name by content: `tiles/boundaries/{sha256-first-16-hex}.pmtiles`. Upload to `media` (skip if the blob exists) with
   `Content-Type: application/vnd.pmtiles`, no `Content-Encoding` (tiles are compressed internally),
   `Cache-Control: public, max-age=31536000, immutable`.
4. Upsert public site setting `map.tiles` =
   `{ "url": "...", "version": "<boundaries.version>", "layers": { "cd": 435, ... }, "attribution": "...", "publishedAt": "..." }`.
   The attribution string credits the U.S. Census Bureau and, because VTDs are included,
   "Precincts: Dave's Redistricting (dra2020/vtd_data), CC BY-SA 4.0" plus each loaded state precinct source.
5. Locally (Azurite connection string detected), also set a blob-service CORS rule allowing `GET`/`HEAD` with `Range`
   from `http://localhost:5173`.
6. Print URL, size, per-layer feature counts, the largest tile size per layer, and whether the content changed.

### `publish-basemap` (streets, run rarely)

1. Download the `pmtiles` CLI (Docker or release binary, pinned) and extract the United States from the newest
   Protomaps daily planet build: `pmtiles extract https://build.protomaps.com/<YYYYMMDD>.pmtiles basemap.pmtiles
   --bbox=-180,17.5,-64,72 --maxzoom=14`. Report the size; if it exceeds 25 GB, retry with `--maxzoom=13`.
2. Upload to `media` as `tiles/basemap/<YYYYMMDD>.pmtiles` (same headers as above).
3. Upload the matching fonts (glyphs) and sprites from `protomaps/basemaps-assets` (pinned commit) under
   `tiles/basemap/assets/`.
4. Upsert public setting `map.basemap` = `{ "url": "...", "glyphs": ".../{fontstack}/{range}.pbf", "sprite": "...", "build": "<YYYYMMDD>", "attribution": "© OpenStreetMap contributors, Protomaps" }`.

Map data is OpenStreetMap (ODbL): attribution must be visible on the map (step 9). Basemap updates are a yearly
runbook item, not a scheduled job.

Costs: Blob storage for the basemap and tiles is a few dollars per month at most. Internet egress beyond the free
100 GB/month is billed per GB; record actual usage in `docs/runbooks/costs.md` after a month in prod.

## Part F — Web: `LocationPrompt` and location memory

`apps/web/src/lib/location.js`:
- `localStorage` key `afi.location.v1` =
  `{ zip, state, keys: { cd, sldu, sldl, county, vtd }, names: {...}, precision, version, locationToken, savedAt }`.
  Never store the address or coordinates.
- `getSavedLocation()`: returns null if missing or if `version` ≠ public setting `boundaries.version`. On a version
  change, zip-precision locations are re-resolved silently by zip; address/device locations show "District maps were
  updated. Please confirm your location."
- **Shared-device ("kiosk") mode**: `?kiosk=1` sets a `sessionStorage` flag; while set, nothing is written to
  `localStorage` and the location resets after a sign-up completes (step 8). Volunteers use it on tablets at events.
- `clearLocation()` for a visible "Change location" link.

`apps/web/src/components/LocationPrompt.jsx` (plain JS + CSS), designed to minimize friction:
1. **Zip first.** One `<form>` with a single field: `<input name="postal-code" autocomplete="postal-code"
   inputmode="numeric" pattern="\d{5}" maxlength="5">` and the button "Show my representatives". Calls
   `GET /v1/lookup/zip/:zip` and resolves immediately with whatever the zip settles (state and senators always; House
   district for most zips).
2. **Refine, optionally.** Below the result: "Add your street address to see your state legislators and precinct" →
   a `<form>` with `address-line1`, `address-level2` (city), `address-level1` (state), and `postal-code` (prefilled),
   each with matching `name` and `autocomplete` attributes and a real submit button, so browser autofill fills the whole
   address in one tap. Note under the button: "We use your address once to find your districts and don't save it."
   → `POST /v1/lookup`. If the zip spans House districts and the visitor skips the address, show candidates with shares
   ("Most of 78701 is in TX-37") and let them pick (precision `user_selected`).
3. **Device location, optional.** A secondary link "Use my current location" → `navigator.geolocation` (high accuracy,
   10 s timeout) → `POST /v1/lookup { point }` → confirm dialog: "Is this where you live? Precinct 101, Travis County —
   use your home location, not where you are right now." Hidden when the URL has a `src` parameter (event QR codes)
   or in kiosk mode, because at events it would return the venue.
4. Emits `onResolved(result)`; saves via `location.js` unless in kiosk mode.

Interim placement (until step 9 builds the landing page): render it above the legacy map when `featureFlags.myDistrict`
is true; on resolve, call the existing `zoomFnRef.current(cdKey)`.

## Part G — Verification

Tests (Vitest + PostGIS container with a small fixture: 2–3 states of districts, a few precinct squares, and synthetic ZCTA squares):
- [ ] For every boundary row, `ST_PointOnSurface(geom)` via `lookupByPoint` returns that key for its type.
- [ ] A zip fully inside one district resolves with precision `zip` and `vtd: null`; a 60/40 split returns
      `needsAddress` and two candidates; an unknown zip returns `needsAddress: true` and no districts.
- [ ] Point lookup returns all six levels and the containing zip; a point outside the U.S. returns 422.
- [ ] Geocoder: mocked Azure Maps success, low-confidence fallback to Census, both failing → 502 `geocoding_unavailable`.
- [ ] `locationToken` round-trips, rejects tampering, and is rejected after `boundaries.version` changes.
- [ ] Logs captured during tests contain no address strings or coordinates.
- [ ] Loader: checksum mismatch aborts without touching existing rows; a state file with a different CRS is reprojected.
- [ ] `publish-tiles` against Azurite: layers and properties are exactly as specified, re-running with unchanged rows
      produces the same blob name and does not re-upload, and `map.tiles` points at it.
- [ ] `LocationPrompt` (Vitest + Testing Library): zip-only flow, address refine flow, candidate pick, kiosk mode writes
      nothing to `localStorage`, device-location link hidden when `src` is present.

Data verification after loading dev and prod (`ops.yml` → `boundaries-verify`):
- [ ] `cd` count = 435 plus at-large handling (each state's count matches apportionment); every current House member's
      `dist_key` exists as a `cd` boundary.
- [ ] `state` = 50 + DC (+ territories only if their members are shown); `sldu`/`sldl` counts per state plausible (Texas
      31 / 150; Nebraska 49 / 0); `county` ≈ 3,200 (TIGER count including equivalents); `vtd` ≈ 175,000 with no state at zero.
- [ ] `zip_codes` ≈ 33,000; ≥ 85% of zips have a CD share ≥ 0.98.
- [ ] Every published tile layer's feature count equals its `boundaries` count.
- [ ] **Every state, automated** (part of `boundaries-verify`). `data/boundaries/check-points.json` lists one public
      building per state and DC (the state capitol; add a second for states with many House districts), as
      `{ state, name, lon, lat }`, coordinates only, no addresses. For each point, compare `lookupByPoint` with the Open
      States location lookup (`GET https://v3.openstates.org/people.geo?lat=&lng=`, key `openstates-api-key`) and
      fail on any `cd`, `sldu`, or `sldl` mismatch. Confirm first whether `people.geo` returns U.S. House members; if
      not, check `cd` against the House member's `dist_key` from step 4 data. Stay within the key's rate limit. Open
      States also builds on Census boundaries, so this mainly catches loading and code-mapping errors rather than
      independently validating the Census lines.
- [ ] Manual: look up the human's 2–3 hand-checked Texas addresses and confirm every level including precinct.
- [ ] Manual: open `boundaries.pmtiles` in the PMTiles viewer (`https://pmtiles.io`, with the blob URL) and spot-check
      LA-6, TX-23, a New Hampshire state house district, and Travis County precincts at zoom 12.

## Part H — Runbook: updating boundaries

Write `docs/runbooks/boundaries.md` containing:
1. Edit `data/boundaries/sources.json` (new TIGER year, a state's official file after redistricting, or a newer state
   precinct release; update `precinct-survey.md` to match), run `load --type <type> [--state XX] --record-checksums` locally, and check the result with
   `publish-tiles` against Azurite. Open a PR with the manifest diff and screenshots.
2. After merge, run `ops.yml` against dev: `boundaries-load` for the changed type, then `build-zips` (unless only
   `vtd` changed — zips never resolve precincts), `boundaries-publish-tiles`, `boundaries-verify`. Check the dev map,
   then repeat for prod. No web deploy is involved.
3. After congressional changes take effect (e.g. January 3 after an election with new maps), load them the same day so
   members and boundaries agree; `verify` lists mismatches.
4. Trigger user re-resolution (step 8 `reresolveUsers`). Browsers re-check their saved location automatically because
   `boundaries.version` changed.
5. Basemap: once a year, run `boundaries-publish-basemap`.
6. Rollback: set `map.tiles` back to the previous blob URL (old blobs are kept) and re-run `load` from the previous commit.

## Acceptance criteria

- [ ] All six boundary types and the zip crosswalk are loaded in dev and prod from `sources.json`, with current
      precincts for Texas and every other state the confirmed survey marks `load`.
- [ ] The automated per-state check passes for every state and DC.
- [ ] `POST /v1/lookup` resolves by zip (with ambiguity handling), address (Azure Maps, Census fallback), and device location.
- [ ] `boundaries.pmtiles` and the U.S. basemap are published to Blob Storage and announced in `map.tiles` and `map.basemap`.
- [ ] `LocationPrompt` works above the legacy map in dev behind the `myDistrict` flag (flag stays off in prod).
- [ ] The admin district picker reads from `/v1/boundaries`.
- [ ] Boundary update runbook exists.

## Rollback

Lookup and tiles are additive and flag-gated; the legacy map is untouched in this step. Reloading boundaries is
idempotent per type. If published tiles are wrong, point `map.tiles` at the previous blob.
