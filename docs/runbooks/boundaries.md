# Runbook: district boundaries

Boundaries (state, congressional, state senate and house, county, precinct) and the zip crosswalk live in PostGIS
(`boundaries`, `zip_boundaries`, `zip_codes`). Every input file is listed in `data/boundaries/sources.json` with a
pinned SHA-256 checksum; the loader never writes from an unpinned or changed file. Lookups (`/v1/lookup`), the
boundary API (`/v1/boundaries`), and the published map tiles all come from those tables.

Public site settings written by the tool:

| Setting | Meaning |
|---|---|
| `boundaries.version` | First 12 hex of SHA-256 over every loaded source file. Changes on any load. Location tokens and saved browser locations are tied to it. |
| `map.tiles` | `{ url, version, layers, attribution, publishedAt }` for the current `boundaries.pmtiles` blob |
| `map.basemap` | `{ url, glyphs, sprite, build, attribution }` for the street basemap |

## The tool

`npm run boundaries -- <command>`. Locally it reads `DATABASE_URL` and `AZURE_STORAGE_CONNECTION_STRING` from
`apps/api/.env`; in dev/prod `ops.yml` sets `DATABASE_URL` from Key Vault and `STORAGE_ACCOUNT_NAME` (uploads use the
GitHub deploy identity, which has Storage Blob Data Contributor).

| Command | What it does |
|---|---|
| `load --type <type> [--state XX] [--record-checksums]` | Downloads that type's inputs to `data/raw/` (cached by file name), verifies every checksum first, then replaces all rows of the type (or of the type in that state) in one transaction and updates `boundaries.version` |
| `load-all [--states TX,WY]` | `load` for `state`, `cd`, `sldu`, `sldl`, `county`, `vtd` in that order. `state` and `county` always load nationwide |
| `build-zips [--states TX,WY]` | Rebuilds the zip crosswalk from the Census ZCTA file: share of each zip's area in each boundary (shares under 0.5% dropped) |
| `publish-tiles` | Exports every type, runs tippecanoe (Docker, `afi-tippecanoe:2.79.0`, built from the pinned tag on first use), uploads `tiles/boundaries/<hash>.pmtiles` to the `media` container if new, and updates `map.tiles` |
| `publish-basemap [--build YYYYMMDD] [--bbox=W,S,E,N] [--maxzoom N]` | Extracts the U.S. from a Protomaps daily build, uploads it with fonts and sprites, and updates `map.basemap` |
| `verify [--states TX,WY] [--skip-openstates]` | Counts, member/district agreement, zip coverage, tile counts, and the per-state check points (below). Exits non-zero on any failure |
| `sld-name-map [--states TX,NH]` | Matches Open States' current legislators' district names to loaded `sldu`/`sldl` boundaries (as the weekly `syncStateLegislators` job does) and writes `data/raw/sld-name-map-report.json`: per state the unmatched `overrideKey`s, boundaries no legislator claims, and overrides that point at missing boundaries. Fix mismatches in `data/boundaries/sld-overrides.json` |
| `fetch [--type T] [--states ...] --record-checksums` | Downloads and pins checksums without loading |
| `inspect <file> [--entry regex] [--srid N]` | Prints a source file's coordinate system, feature count, and fields (no database) |

Every command but `inspect` accepts `--manifest <path>` to test a manifest copy.

### Manifest entries

See the `Layer` type in `tools/boundaries/src/manifest.ts`. Notes for adding a source:

- One state per type per layer: when a state gets its own file, add it to the national/pattern layer's
  `exceptStates` (the loader refuses overlapping coverage).
- `fileName` is required when the URL doesn't end in a distinctive name (all ArcGIS Hub `.../shapefile?layers=0`
  downloads).
- Projected files whose `.prj` has no EPSG authority need `srid` (the loader stops and says so). Texas's file is the
  Texas State Mapping System, EPSG:3081.
- Precinct layers: `fields.code` may list several fields (joined with "-"). Without a county FIPS field, each precinct
  is assigned to the county it overlaps most. Features sharing a county and code are dissolved into one precinct, so
  precinct-split files load as precincts.
- `where` keeps only features whose property is in a list; `exclude` drops listed values (California's `water`
  placeholder polygons). A file whose name field is also its code shows the source text as the name.
- `attribution` is shown with the tiles; set it whenever the terms ask for credit.

ArcGIS Hub regenerates its export zips when a publisher edits the data, which changes the checksum. A checksum
mismatch therefore usually means the state republished: delete the cached file in `data/raw/`, re-run with
`--record-checksums`, review the row counts, and update the manifest in a PR.

### Precinct sources

`data/boundaries/precinct-survey.md` records, per state, the current statewide precinct file (or "none found") and
the decision, followed by loader notes per state. The 32 states marked `load` have a `<st>-vtd-current` layer; all
others use the 2020 Census VTDs from `dra2020/vtd_data` (CC BY-SA 4.0, may not be sold). A human confirms the survey before the first prod load and on any
change to it. Re-survey once a year (after the November election), and whenever a state announces new precincts.

### Source mirror

Each environment's storage account has a private `boundaries-raw` container holding the exact files pinned in
`sources.json`. `ops.yml` fetches from it before any boundaries task and, after a successful run, saves any pinned
file it downloaded that the mirror lacks. The loader verifies every checksum either way. The mirror exists because:

- some publishers refuse connections from cloud runners (Georgia's `legis.ga.gov` does), and
- ArcGIS Hub `api/download/v1` exports are regenerated on request with new bytes, so the checksum recorded locally
  may never be served again.

When you add or change a source, upload the file you recorded the checksum from to **both** environments (an
admin with Storage Blob Data Contributor on the account):

```bash
az storage blob upload --auth-mode login --account-name <stafi... account> -c boundaries-raw -n "<file name>" -f "data/raw/<file name>"
```

Old files can stay; only names listed in `checksums` are used.

## Updating boundaries

1. Edit `data/boundaries/sources.json` (new TIGER year, a state's official file after redistricting, or a newer
   state precinct release; update `precinct-survey.md` to match). Run
   `npm run boundaries -- load --type <type> [--state XX] --record-checksums` locally, then `publish-tiles` against
   Azurite and look at the result. Open a PR with the manifest diff and screenshots.
2. After merge, run `ops.yml` against **dev**, one task at a time:
   `boundaries-load` (inputs `type`, optional `state`) → `boundaries-build-zips` (skip when only `vtd` changed: zips
   never resolve precincts) → `boundaries-publish-tiles` → `boundaries-verify`. Check the dev map, then repeat for
   **prod** (approval required). No web deploy is involved. For a full rebuild, `boundaries-load-all` runs load,
   zips, tiles and verify in one job (about 1–2 hours; the job timeout is 180 minutes).
3. After congressional changes take effect (e.g. January 3 after an election with new maps), load them the same day so
   members and boundaries agree; `verify` lists every House member whose `dist_key` has no boundary.
4. Trigger user re-resolution (step 8 `reresolveUsers`). Browsers re-check their saved location automatically because
   `boundaries.version` changed: zip-level locations re-resolve silently; address and device locations ask the visitor
   to confirm (the address was never stored).
5. Basemap: once a year, run `boundaries-publish-basemap`. It picks the newest Protomaps build; the old blob stays.
6. Rollback: set `map.tiles` back to the previous blob URL (old blobs are kept; find them under `tiles/boundaries/` in
   the `media` container) and re-run `load` from the previous commit's manifest.

## Verification

`boundaries-verify` (also the last step of `boundaries-load-all`) checks:

- 50 states + DC; 3,100–3,300 counties; per state, `cd` = House seats, at least one county and precinct, plausible
  `sldu`/`sldl` counts (exact for Texas 31/150 and Nebraska 49/0).
- Nationwide: 435 districts and at least 150,000 precincts.
- Every current House member's `dist_key` is a loaded `cd`.
- At least 30,000 zips, and at least 85% of them inside one congressional district (share ≥ 0.98).
- `map.tiles.version` equals `boundaries.version`, and each tile layer's feature count equals its row count.
- Check points (`data/boundaries/check-points.json`: every state capitol and DC's Wilson Building, plus city halls in
  large states; coordinates only): each must resolve its state, district, county and precinct, and match Open States
  (`people.geo`) for `cd`, `sldu`, `sldl`. Needs Key Vault secret `openstates-api-key` (a free Open States API key);
  without it `ops.yml` passes `--skip-openstates`. Requests are
  spaced 6.5 s apart to stay within the free tier. If Open States still answers HTTP 429 after four tries (usually the
  key's daily quota is used up), verify skips the remaining comparisons with a warning instead of failing; the
  geometry checks still run, so rerun verify the next day to get the Open States comparison.

Manual checks after a prod load:

- Look up the 2–3 hand-checked Texas addresses and confirm every level including precinct.
- Open the `map.tiles` URL in https://pmtiles.io and spot-check LA-6, TX-23, a New Hampshire state house district,
  and Travis County precincts at zoom 12.

## Privacy

Lookups never store or log street addresses or coordinates. The API keeps only the zip, resolved boundary keys, and
precision, and logs only the geocoder used and whether it matched. The browser stores the same in
`localStorage['afi.location.v1']` (nothing in kiosk mode, `?kiosk=1`).
