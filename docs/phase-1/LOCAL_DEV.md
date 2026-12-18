# Local development

## Prerequisites

- **Node 24** (`.nvmrc`). With nvm: `nvm install && nvm use`.
- **Docker Desktop**, running. It hosts Postgres/PostGIS, Azurite (Azure Storage emulator), and Mailpit
  (catches outgoing email), and the API tests start their own PostGIS container through Testcontainers.
- Optional, for `apps/jobs` only: Azure Functions Core Tools v4 (`brew tap azure/functions && brew install azure-functions-core-tools@4`).

## First-time setup

```sh
npm ci
cp apps/api/.env.example apps/api/.env
# Fill SESSION_SECRET in apps/api/.env with: openssl rand -hex 32, and CONGRESS_API_KEY with your key
cp apps/jobs/local.settings.json.example apps/jobs/local.settings.json   # set CONGRESS_API_KEY here too
```

The web app needs no `.env` locally. Congress.gov is called only by the API and the jobs; the key never goes
into a front-end build. Get a personal key at https://api.data.gov/signup/ (the shared organizational key
lives only in Key Vault).

Load member data once (and again whenever you reset the database):

```sh
npm run job -w @afi/jobs -- syncMembers       # ~3 list calls + up to 150 member details
npm run job -w @afi/jobs -- syncMemberBills   # optional; the API also fetches legislation on demand
```

The CLI reads `apps/jobs/local.settings.json`. Set `MEMBER_DETAIL_BATCH=600` in it to fill every member's
contact details in one run.

Load the initial House ratings (from `data/seed/ratings/house-initial.csv`) once Docker is up and migrations
have run. Run it after the member sync so ratings link to members. It is idempotent:

```sh
npm run seed:legacy -w @afi/api
```

Endorsement photos and archived CSVs go to Azurite; the API creates the `media` (public) and `uploads`
(private) containers on first use.

Load district boundaries for a couple of states (once per database reset). The first run downloads about 1 GB
into `data/raw/` (gitignored, cached by file name) and builds the tippecanoe Docker image (about 15 minutes, once):

```sh
npm run boundaries -- load-all --states TX,WY && npm run boundaries -- build-zips --states TX,WY && npm run boundaries -- publish-tiles
```

`state` and `county` are always loaded nationwide; the other types only for the listed states. Zip and address
lookups (`/v1/lookup`) then work for those states. For a local street basemap, extract a small area (a few hundred
MB; write the bbox with `=` because it starts with a minus sign):
`npm run boundaries -- publish-basemap --bbox=-98.1,30.1,-97.5,30.5`. Without `AZURE_MAPS_KEY`, address lookups use
the Census Geocoder only. See `docs/runbooks/boundaries.md` for the full tool reference.

### Landing page (`/`)

Without `map.tiles` the map is a plain grey background and Explore says "District map data is not available yet";
without `map.basemap` the personal view draws the visitor's outlines on the grey background. Both settings are
written by `publish-tiles` and `publish-basemap` above.

Turn on the `myDistrict` feature flag (and `signup` for the Join call to action) to get the location prompt and the
personal view; with it off `/` is the national Explore map, like the legacy page. Enter a zip or street address,
or open a deep link such as http://localhost:5173/district/TX-23 or `/district/TX-U-14`.

State legislators come from Open States' bulk CSVs, which need no key (`OPENSTATES_API_KEY` is only a fallback for
a state whose bulk file is missing). Sync the states you loaded, then check how the districts matched:

```sh
npm run build -w @afi/jobs && STATES=TX,WY npm run job -w @afi/jobs -- syncStateLegislators
npm run boundaries -- sld-name-map --states TX,WY   # writes data/raw/sld-name-map-report.json
```

State legislators' photos are served only from our own thumbnails. Copy them into Azurite's `media` container with
`npm run job -w @afi/jobs -- syncLegislatorPhotos` (needs `AZURE_STORAGE_CONNECTION_STRING`, as in
`local.settings.json.example`); until then the cards show an empty photo frame.

Districts that match neither by name nor by number go in `data/boundaries/sld-overrides.json`
(`{ "NH-L-Rockingham 33": "NH-L-409" }`: the report's `overrideKey` → a boundary key from its `unclaimed` list). Senate ratings import
from the admin's **Ratings → Chamber: U.S. Senate**; local officials are curated under **Local officials** (or CSV
import) and appear once published. The "Know your local officials? Tell us" link shows only when the
`contact.localOfficialsEmail` site setting is set.

To run a second checkout beside another one, give its API its own `PORT` and point Vite at it:
`API_PROXY_TARGET=http://localhost:4010 npm run dev -w @afi/web -- --port 5183` (and set `PUBLIC_WEB_ORIGIN` to
that origin before publishing tiles, so Azurite allows its range requests).

### Bills and lobbying (step 9b)

The landing page's **Bills** and **Lobbying** sections load lazily from `/v1/legislation` and
`/v1/members/:bioguideId/lobbying`, and stay hidden until there is data. Fill them with the jobs CLI (keys in
`apps/jobs/local.settings.json`):

```sh
npm run job -w @afi/jobs -- syncMemberBills          # federal sponsored + cosponsored bills (CONGRESS_API_KEY)
STATES=TX npm run job -w @afi/jobs -- syncStateBills # Open States bills (OPENSTATES_API_KEY; run syncStateLegislators first)
npm run job -w @afi/jobs -- syncMemberCommittees     # FEC committees for LD-203 matching (CONGRESS_API_KEY works for OpenFEC)
npm run job -w @afi/jobs -- syncLda                  # LDA filings + contributions, then matching (LDA_API_KEY optional)
```

`syncStateBills` and `syncLda` resume where they stopped (cursors in the `sync_cursors` table): the first runs
load a whole session per state and two years of LDA reports, which takes several runs at the APIs' rate limits.
Limit a local run with `OPENSTATES_MAX_REQUESTS`, `LDA_MAX_REQUESTS` or `LDA_MAX_MINUTES`; delete a row of
`sync_cursors` to start that sync over. The LDA API moved to `https://lda.gov/api/v1/` (lda.senate.gov was
retired on 2026-07-31); without `LDA_API_KEY` it allows 15 requests a minute.

Editors add tracked bills (search, summary, our position) under **Tracked bills** and review honoree-name
matches under **Lobbying matches** in the admin; only approved matches are shown publicly.

## Volunteer accounts (sign-up and email)

Account emails (sign-up confirmation, sign-in links, email change, deletion notice) go to Mailpit locally:
`apps/api/.env` has `SMTP_URL=smtp://localhost:1025`, and `MAIL_FROM` is optional there. Open
http://localhost:8025 to read them. Dev and prod send through Azure Communication Services
(`ACS_CONNECTION_STRING` and `MAIL_FROM`, both set by the infra).

To try the full flow locally:

1. Load boundaries for at least one state (above), so zip codes resolve.
2. Seed placeholder Terms and Privacy pages (refuses to run with `APP_ENV=prod`; never overwrites real text):
   `npm run seed:placeholder-policies -w @afi/api`
3. Turn on the `signup` flag:
   `psql postgresql://afi:afi@localhost:5432/afi -c "UPDATE site_settings SET value = jsonb_set(value, '{signup}', 'true') WHERE key = 'feature_flags'"`
4. Open http://localhost:5173/join, sign up, open the email in Mailpit, and press **Confirm and continue**.
   `/account` then shows your districts, preferences, data export, and account deletion.

Add `?kiosk=1` to the `/join` URL to test shared-tablet mode (nothing is saved in the browser and the form resets
after each sign-up), and `?src=<event-slug>` to test event attribution. The admin's **Event QR code** page builds
these links.

The jobs app runs `cleanupAuth` daily and `reresolveUsers` when the admin's **Subscribers → Re-resolve districts**
button queues it (Azurite queue `maintenance`, created on first use). Run either locally with
`npm run job -w @afi/jobs -- cleanupAuth` or `-- reresolveUsers`.

## Run

```sh
npm run dev
```

This starts the Docker services (waiting until Postgres accepts connections), applies database migrations,
then runs the API (`http://localhost:4000`) and the web app (`http://localhost:5173`) side by side.
Vite proxies `/v1/*` to the API, so `http://localhost:5173/v1/health` should return `{"status":"ok",...}`.

| Service | URL |
|---|---|
| Web | http://localhost:5173 |
| API | http://localhost:4000/v1/health |
| Postgres | `postgresql://afi:afi@localhost:5432/afi` |
| Mailpit inbox | http://localhost:8025 (SMTP on 1025) |
| Azurite | blob 10000, queue 10001, table 10002 |

Stop the app with Ctrl+C; stop the containers with `docker compose down` (add `-v` to wipe the database).

### Jobs (optional)

```sh
npm run build -w @afi/jobs
cd apps/jobs && func start
```

Timer functions can be triggered on demand with
`curl -X POST http://localhost:7071/admin/functions/heartbeat -H 'content-type: application/json' -d '{}'`.

### Admin (optional)

`/admin` signs in with the dev Entra apps (`afi-admin-spa-dev`, which allows `http://localhost:5173/admin/auth`).
Your account needs a role on `afi-admin-api-dev`. Use the values printed by `infra/scripts/entra-admin-apps.sh dev`
(also in `docs/phase-1/values.md`):

```sh
# apps/api/.env
ENTRA_TENANT_ID=<tenant ID>
ENTRA_ADMIN_API_CLIENT_ID=<API_CLIENT_ID>

# apps/web/.env
VITE_ENTRA_TENANT_ID=<tenant ID>
VITE_ENTRA_ADMIN_SPA_CLIENT_ID=<SPA_CLIENT_ID>
VITE_ENTRA_ADMIN_API_SCOPE=api://afi-admin-api-dev/access_as_admin
```

Without them the admin shows "not configured" and `/v1/admin/*` returns 503. API tests sign their own tokens, so they
need none of this.

## Database changes

The Drizzle schema lives in `packages/db/src/schema`; migrations are committed in `packages/db/migrations`.

```sh
# after editing the schema
npm run db:generate -w @afi/db -- --name=<short_description>
# hand-written SQL (extensions, seed data, backfills)
npm run db:generate -w @afi/db -- --custom --name=<short_description>
npm run db:migrate -w @afi/api
```

Deploys run the same migrations automatically, under a Postgres advisory lock, before the API is updated.

## Tests

```sh
npm test
```

API, `@afi/congress` and `@afi/boundaries` tests start a throwaway PostGIS container. The boundaries
`publish-tiles` test runs only when the `afi-tippecanoe:2.79.0` image exists locally (always in CI). To use an existing database instead, set
`TEST_DATABASE_URL` (CI does this with a service container). Tests apply migrations to it. API tests also
start an Azurite container for the media service (or use `TEST_AZURITE_CONNECTION_STRING`).

## Data tasks in dev/prod

Run `.github/workflows/ops.yml` from the Actions tab (inputs: `environment`, `task`). It runs as the GitHub
deploy identity, so no personal Azure roles are needed, and prod still requires approval.

### Email reminders and elections (step 10)

```bash
npm run seed:test-elections -w @afi/api -- TX     # fake TEST elections, registration deadline 3 days out
# Set reminders.sendHourLocal to the current hour in your test user's time zone, then:
npm run job -w @afi/jobs -- scheduleReminders     # queues reminders (Azurite queue + email_messages rows)
npm run job -w @afi/jobs -- sendQueued            # sends them to Mailpit (http://localhost:8025) without func start
```

`UNSUBSCRIBE_SECRET` must match in `apps/api/.env` and `apps/jobs/local.settings.json`. Simulate one-click
unsubscribe with `curl -X POST -d List-Unsubscribe=One-Click "<List-Unsubscribe URL from the email>"`.
