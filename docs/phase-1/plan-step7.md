# Phase 1 — Step 7: District Boundaries in PostGIS, Map Geometry from PostGIS, and Zip/Address Lookup

## Goal

1. Given a zip code (and optionally a street address), resolve a user's U.S. House district,
   state senate district, state house district, and county. Boundaries live in PostGIS so the
   lookup is fast, private, and consistent with the map.
2. Make PostGIS the single source of truth for map geometry too. The national district map is
   published from PostGIS as a static, cacheable file in Blob Storage; the web app no longer builds
   or bundles `geo.json` (step 0, "Where data lives").

## Prerequisites

- Step 6 complete.
- `AZURE_MAPS_KEY` present in Key Vault (created in step 2) and in local `apps/api/.env` for development.
- `.github/workflows/ops.yml` from step 5 (this step adds tasks to it).

No new Azure resources, roles, or human inputs are needed: the map file goes into the existing public `media`
container, whose CORS rule already allows `https://<DOMAIN>` and `https://*.azurestaticapps.net`
(`www.<DOMAIN>` redirects to the apex), and the GitHub identity already has Storage Blob Data Contributor.

## Key design rules

1. **The map and the lookup must agree, by construction.** Both read the same `boundaries` rows: the lookup
   queries them directly, and the map file is generated from them. There is no second copy of the geometry
   that could drift.
2. **Mid-decade redistricting is real.** Several states changed congressional maps between 2024 and 2026.
   The versioned files in `data/boundaries/` are the reviewed input; updating boundaries is a data operation
   with a runbook (Part H), not an admin-panel feature. Geometry edits need a code-review-style diff and a
   visual check, which a form cannot give.
3. **Privacy:** never store or log street addresses. Store only zip, resolved boundary keys, and lookup precision.

## Part A — Boundary source files in the repo

- [ ] Move `apps/web/geojson/` to `data/boundaries/cd/` (`git mv`). These ~20 MB of source files stay in git so
      boundary changes are reviewed in PRs. Larger sources (TIGER, precincts) are downloaded, never committed.
      This breaks the web `prebuild` script until Part E removes it; do Parts A–E in one PR.
- [ ] Add Alaska and Hawaii congressional districts (currently missing):
  - Download the latest Census TIGER/Line congressional district file
    (`https://www2.census.gov/geo/tiger/TIGER{YEAR}/CD/` — list the directory to find the newest year and file name,
    e.g. `tl_{YEAR}_us_cd119.zip`).
  - Write `tools/boundaries/extract-cd.mjs` that reads the shapefile with the `shapefile` npm package, filters
    `STATEFP` `02` and `15`, and writes `data/boundaries/cd/alaska.geojson` and `hawaii.geojson` with
    `properties.NAME` = district number without leading zeros, at-large `00` → `"1"`.
- [ ] Move `STATE_ABBR` (file stem → USPS, now including `alaska: 'AK', hawaii: 'HI'`) from
      `apps/web/scripts/simplify-geo.js` into `tools/boundaries/lib/state-files.mjs`, and the simplification code
      (`simplifyGeometry`, `round4`, `TOLERANCE = 0.002`, `simplify-js`) into `tools/boundaries/lib/simplify.mjs`,
      unchanged, so the published map looks exactly like today's. The web app's copy is deleted in Part E.

## Part B — Schema (`packages/db`)

```ts
export const boundaryType = pgEnum('boundary_type', ['cd', 'sldu', 'sldl', 'county']);

export const boundaries = pgTable('boundaries', {
  id: serial('id').primaryKey(),
  type: boundaryType('type').notNull(),
  state: char('state', { length: 2 }).notNull(),
  key: text('key').notNull(),          // cd: "TX-23"; sldu: "TX-U-14"; sldl: "TX-L-121"; county: "48453" (GEOID)
  code: text('code').notNull(),        // raw district/county code from the source ("23" for TX-23)
  name: text('name').notNull(),        // "Texas's 23rd Congressional District", "State Senate District 14", "Travis County"
  vintage: text('vintage').notNull(),  // "repo-geojson@<git sha>" or "tiger2025"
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
  type: boundaryType('type').notNull(),
  boundaryKey: text('boundary_key').notNull(),
  share: numeric('share', { precision: 5, scale: 4 }).notNull(), // fraction of the ZCTA's land area in this boundary
}, (t) => [primaryKey({ columns: [t.zip, t.type, t.boundaryKey] })]);

export const zipCodes = pgTable('zip_codes', {
  zip: char('zip', { length: 5 }).primaryKey(),
  state: char('state', { length: 2 }).notNull(),   // state containing most of the ZCTA
  // centroid geometry(Point, 4326) added via custom SQL
});
```

## Part C — Loader tool (`tools/boundaries/`)

A Node CLI (`npm run boundaries -- <command>`) with `DATABASE_URL` from env. Commands:

| Command | Source | Notes |
|---|---|---|
| `load-cd` | `data/boundaries/cd/*.geojson` | key = `"{STATE}-{NAME}"`, `code` = `NAME`; vintage `repo-geojson@<git sha>`; replaces all `cd` rows in one transaction |
| `load-sld --year YYYY` | TIGER `SLDU/tl_{YEAR}_{FIPS}_sldu.zip` and `SLDL/tl_{YEAR}_{FIPS}_sldl.zip` for each state FIPS | Use `SLDUST`/`SLDLST` for `code`, `NAMELSAD` for `name`; strip leading zeros from numeric codes; keep alphanumeric codes as-is (e.g. NH, VT, MA). Nebraska has no SLDL (unicameral) — skip missing files gracefully. Codes `ZZZ` (undefined areas) are skipped |
| `load-counties --year YYYY` | TIGER `COUNTY/tl_{YEAR}_us_county.zip` | key = `GEOID`; `name` = `NAMELSAD` |
| `build-zips --year YYYY` | TIGER `ZCTA520/tl_{YEAR}_us_zcta520.zip` | See below |
| `publish-map --layer cd` | `boundaries` (type `cd`) | Part D |
| `verify` | DB + published map | Self-consistency checks (Part G) |

Implementation details:
- Download into `data/raw/` (gitignored — add to `.gitignore`), cache by filename.
- Read shapefiles with the `shapefile` package; insert in batches of 200 with
  `ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($geojson), 4326)), 3))`.
  TIGER files are in NAD83 (EPSG:4269); treat as 4326 (sub-meter difference, acceptable for district lookup).
- `build-zips`:
  1. Load ZCTA polygons into a temporary unlogged table `tmp_zcta(zip, geom)` with a GIST index.
  2. For each boundary type, compute
     `share = ST_Area(ST_Intersection(z.geom, b.geom)::geography) / ST_Area(z.geom::geography)` for intersecting
     pairs, keep shares ≥ 0.005, and insert into `zip_boundaries`. Process state by state to bound memory.
  3. Fill `zip_codes` with `ST_PointOnSurface(z.geom)` and the state with the largest share.
  4. Drop `tmp_zcta`.
  This takes a while for the full country (one-time per boundary update).
- USPS zip codes and Census ZCTAs differ (PO-box-only zips have no ZCTA). Unknown zips fall back to "please enter your address".
- Where to run it: locally against the Docker database; in dev/prod through `ops.yml` (step 5). Add `task` choices
  `boundaries-load-cd`, `boundaries-publish-map`, `boundaries-load-all` (`load-cd`, `load-sld`, `load-counties`,
  `build-zips`, `publish-map`, `verify` in order; inputs `year`), and `boundaries-verify`. Set `timeout-minutes: 120`
  on the job for `build-zips`. No developer needs personal Postgres or Storage access.

## Part D — Publish the map layer from PostGIS

`publish-map --layer cd`:

1. `SELECT state, code, ST_AsGeoJSON(geom) FROM boundaries WHERE type = 'cd' AND state NOT IN ('AK', 'HI') ORDER BY state, code`.
   **AK/HI stay off the map for now**: the map's projection fits lon/lat bounds, so including them would shrink the
   contiguous U.S. (an inset is in the step 12 backlog). They remain in `boundaries` for the lookup.
2. Simplify each geometry with `tools/boundaries/lib/simplify.mjs` and emit features shaped exactly as today:
   `{ type: 'Feature', properties: { NAME: code, state }, geometry }`, so `EndorsedMap.jsx` needs no rendering changes.
3. Serialize the `FeatureCollection`, gzip it, and name it by content: `maps/cd/{sha256-first-16-hex}.json`.
4. Upload to the `media` container (skip if the blob exists) with `Content-Type: application/json`,
   `Content-Encoding: gzip`, `Cache-Control: public, max-age=31536000, immutable`. Use `DefaultAzureCredential`
   in Azure and `AZURE_STORAGE_CONNECTION_STRING` for Azurite; reuse the step 5 media service's blob client setup.
5. Upsert public site setting `map.cd` =
   `{ "url": "<MEDIA_BASE_URL>/maps/cd/<hash>.json", "vintage": "<vintage of the rows>", "featureCount": 432, "publishedAt": "..." }`
   (`is_public = true`). The API's `/v1/config` cache (30 s) picks it up; no deploy is needed.
6. Locally (Azurite connection string detected), also set a blob-service CORS rule allowing `GET` from
   `http://localhost:5173` so the dev server can fetch the file.
7. Print the URL, size (raw and gzipped), feature count, and whether the content changed.

Old map blobs are left in place (they are small and immutable; cached pages may still reference them).

## Part E — Web app: load the map from the published file

- [ ] `apps/web/src/lib/config.js`: export `loadConfig()`.
- [ ] `apps/web/src/data/loadGeo.js`:
  ```js
  import { loadConfig } from '../lib/config';
  export async function loadGeo() {
    const url = (await loadConfig()).settings['map.cd']?.url;
    if (!url) throw new Error('Map geometry has not been published (site setting map.cd)');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load map geometry: ${res.status}`);
    return res.json();
  }
  ```
  The returned shape is unchanged, so `EndorsedMap.jsx` and the step 6 admin district picker keep working.
- [ ] Delete `apps/web/public/geo.json`, `apps/web/scripts/simplify-geo.js`, the `predev`/`prebuild`/`simplify`
      scripts, and the `simplify-js` dependency from `apps/web/package.json` (it moves to `tools/boundaries`).
- [ ] `staticwebapp.config.json`: remove the `/geo.json` route header; add `https://*.blob.core.windows.net` to
      `connect-src` in the CSP (`img-src` already has it).
- [ ] `docs/phase-1/LOCAL_DEV.md`: after the member-data step, add
      `npm run boundaries -- load-cd && npm run boundaries -- publish-map --layer cd` (once per database reset).
      Until it runs, the local map shows its existing load-error state.
- [ ] Rollout in each environment right after the deploy (same pattern as the step 5 seed): run `ops.yml` with
      `boundaries-load-cd`, then `boundaries-publish-map`. Until then that environment's map does not render, which
      step 0 allows. Run `boundaries-load-all` afterwards for the lookup tables.

## Part F — Lookup service (`apps/api/src/services/lookup.ts`)

```ts
type Precision = 'address' | 'zip';
interface LookupResult {
  precision: Precision;
  zip: string;
  state: string | null;
  districts: { cd: Boundary | null; sldu: Boundary | null; sldl: Boundary | null; county: Boundary | null };
  candidates: { cd: CandidateShare[]; sldu: CandidateShare[]; sldl: CandidateShare[] }; // populated only for zip precision
  needsAddress: boolean;    // true when cd is ambiguous for a zip lookup, or zip unknown
  warnings: string[];       // e.g. 'zip_mismatch' when the geocoded address is in a different zip
}
```

- `lookupByPoint(lon, lat)`: one query returning the containing boundary of each type:
  `SELECT type, key, name, state FROM boundaries WHERE ST_Intersects(geom, ST_SetSRID(ST_MakePoint($1,$2),4326))`.
- `lookupByZip(zip)`: read `zip_boundaries`; for each type pick the top share; a type is **resolved** if its top share ≥ 0.98,
  otherwise leave it null and list candidates. `needsAddress = cd unresolved`.
- `geocode(address, zip)`:
  1. Azure Maps Geocoding: `GET https://atlas.microsoft.com/geocode?api-version=2023-06-01&query=<address, zip>&countryRegion=US&top=1`
     with header `subscription-key: AZURE_MAPS_KEY`. Accept the first feature only if `properties.confidence` is
     `High` or `Medium` and `properties.type` is an address-level match (`Address` or point-level result); take
     `geometry.coordinates` as `[lon, lat]`.
  2. Fallback (no result or Maps error): Census Geocoder
     `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=<...>&benchmark=Public_AR_Current&format=json`,
     first `result.addressMatches[].coordinates` (`x` = lon, `y` = lat).
  3. Timeouts 5 s each. Never log the address (log only success/failure and provider).
- `lookup({ zip, address? })`: address present → geocode → `lookupByPoint` (precision `address`); add `zip_mismatch` warning if
  the geocoded zip differs. Otherwise → `lookupByZip`.

### API routes and web component

Routes:

| Route | Behavior |
|---|---|
| `GET /v1/lookup/zip/:zip` | `lookupByZip`; `Cache-Control: public, max-age=86400`; validate `^\d{5}$` |
| `POST /v1/lookup` | Body `{ zip, address? }` (address max 200 chars). Rate limit 20/min per IP and 200/day per IP. `Cache-Control: no-store` |
| `GET /v1/boundaries/:type/:key` | Name, state, and simplified GeoJSON (`ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.001), 5)`) for drawing a single state-legislative district later; cache 1 day. Not used for the national map (Part D) |

Each `Boundary` in responses: `{ type, key, name, state }`. For `cd`, also include the current House member summary
(name, party, bioguideId, final rating) by joining `members` and the current ratings period, to save a round trip.

Web component `apps/web/src/components/DistrictFinder.jsx` (plain JS + CSS):
- Zip input (5 digits) → `GET /v1/lookup/zip/:zip`. If `needsAddress`, reveal a street address field with the note
  "Your zip code spans more than one district. Enter your street address — we use it once to find your district and don't save it."
  → `POST /v1/lookup`.
- If the user prefers not to enter an address, show the candidate districts with their shares ("Most of 78701 is in TX-37") and let them pick.
- Emits `onResolved(result)`.
- On the map page, render it above the map only when `featureFlags.myDistrict` is true; on resolve, call the existing
  `zoomFnRef.current(distKey)` to zoom to and select the district.

## Part G — Verification

Tests (Vitest + PostGIS container with a small fixture: 2–3 states of CD GeoJSON and a handful of synthetic ZCTA squares):
- [ ] For every `cd` row, `ST_PointOnSurface(geom)` looked up via `lookupByPoint` returns that same key.
- [ ] A zip fully inside one district resolves with precision `zip`; a zip split 60/40 returns `needsAddress` and two candidates.
- [ ] Unknown zip → `needsAddress: true`, no districts.
- [ ] Geocoder: mocked Azure Maps success, low-confidence fallback to Census, both failing → 502 `geocoding_unavailable`.
- [ ] Logs captured during tests contain no address strings.
- [ ] `publish-map` against Azurite: feature properties are exactly `{ NAME, state }`, AK/HI are excluded, re-running with
      unchanged rows produces the same blob name and does not re-upload, and `map.cd` points at it.
- [ ] Parity with the old build: compare `publish-map`'s output (decompressed) with `apps/web/public/geo.json` as committed
      on `main` (`git show origin/main:apps/web/public/geo.json`). The sets of `{state}-{NAME}` keys must be identical (432)
      and the vertex counts within 1% (PostGIS may reorder or normalize rings, so byte equality is not expected).

Data verification after loading dev and prod (`ops.yml` → `boundaries-verify`, i.e. `npm run boundaries -- verify`):
- [ ] `cd` count = 435 (432 on the map + AK 1 + HI 2); every feature key in the published `map.cd` file exists in
      `boundaries`, and every non-AK/HI `cd` row is in the file.
- [ ] Every current House member's `dist_key` exists as a `cd` boundary (list mismatches — they indicate stale boundaries or data).
- [ ] `sldu` and `sldl` counts per state are plausible (e.g., Texas 31 senate / 150 house; Nebraska 49 senate / 0 house).
- [ ] `zip_codes` count ≈ 33,000; ≥ 85% of zips have a CD share ≥ 0.98.
- [ ] Manual: look up 5 known addresses (ask the human for addresses of offices they know) and confirm the districts.
- [ ] Manual: the map in dev and prod looks the same as before (screenshots of the full map, LA-5, TX-23), and the browser
      Network tab shows the geometry coming from `*.blob.core.windows.net` with `content-encoding: gzip`.

## Part H — Runbook: updating boundaries after redistricting

Write `docs/runbooks/boundaries.md` containing:
1. Replace the affected state's file in `data/boundaries/cd/` (same `NAME` property convention) and open a PR. To preview,
   run `load-cd` and `publish-map` locally and check the map at `http://localhost:5173`.
2. After merge, run `ops.yml` against dev: `boundaries-load-cd`, `boundaries-publish-map`, then `build-zips` (via
   `boundaries-load-all` or a dedicated choice) and `boundaries-verify`. Check the dev map, then repeat for prod.
   No web deploy is involved; visitors get the new file within the config cache window.
3. For state legislative changes, run `load-sld --year <new TIGER year>` (or load a state-provided shapefile with a
   `load-sld-file --state XX --chamber upper|lower --file path --code-field F --name-field F` command — add this command now).
4. Re-run `verify`, then trigger the user re-resolution job (step 8 adds `reresolveUsers`) so stored user districts update.
5. Rollback: set `map.cd` back to the previous blob URL (old blobs are kept) and re-run `load-cd` from the previous commit.

## Acceptance criteria

- [ ] Boundaries (CD, SLDU, SLDL, county) and the zip crosswalk are loaded in dev and prod.
- [ ] `POST /v1/lookup` resolves districts by address with Azure Maps (Census fallback) and by zip with ambiguity handling.
- [ ] The public map renders from the `map.cd` file published from PostGIS, with the same 432 districts as before;
      the web build contains no geometry; AK/HI exist in the database.
- [ ] The DistrictFinder works on the map page in dev behind the `myDistrict` flag (flag stays off in prod).
- [ ] Boundary update runbook exists.

## Rollback

Lookup is additive and flag-gated. Reloading boundaries is idempotent per type. If the published map is wrong,
point `map.cd` at the previous blob; if the loader itself is broken, revert the PR (this restores `public/geo.json`
and the build-time script).
