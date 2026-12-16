# Phase 1 — Step 0: Overview, Decisions, and Agent Instructions

Read this file completely before starting any other step. Every later step assumes the
decisions, names, and conventions defined here.

## Mission and positioning

America First Index is a principled, non-partisan civic league organizing disconnected communities across local, state,
and federal levels to further the communal and economic interests of Americans. It operates as a 501(c)(4) social
welfare organization.

Non-partisan does not mean non-political. The organization takes positions on issues and bills, grades officeholders,
and endorses candidates, but:
- Political campaign activity (endorsements and support for candidates or parties) is never the organization's primary
  activity. Most of the product is civic information and community organizing.
- Nothing is exclusive or preferential to any party. Party-specific features (e.g. precinct chair openings) are offered
  for every party on equal terms, and grades and endorsements follow published criteria, not party labels.

Product and copy decisions must keep both true. The political-law review in step 12 confirms this framing and the
disclosures it requires.

## Goal of Phase 1

Turn America First Index from a static infographic into a personalized, admin-managed
application whose home page is about the visitor's own community: who represents them at every level, from
precinct to U.S. Senate, and what is happening that affects them.

**Production downtime is acceptable.** The legacy deployment is torn down in step 1 and the
public site is offline until step 3 brings up the new hosting. After that, prod deploys on every
merge (with an approval gate) and may be briefly broken between steps. Never add work whose only
purpose is keeping the old site running or making a cutover seamless. The existing map's
*functionality* must still be preserved in the new app.

At the end of Phase 1:

1. The existing map, ratings, and endorsements are served from a backend API and
   database instead of hard-coded files. No secrets ship to the browser.
2. Staff manage endorsements, ratings, articles, notifications, the election calendar,
   site text, and email campaigns from an admin panel, without code changes or redeploys.
3. Visitors give a location once (zip first; street address or device location optional),
   remembered in their browser, and the home page becomes their personalized landing page: a
   regional map of the precinct and districts that contain their home, their U.S. House member,
   senators, grades, endorsed challenger, state legislators, local officials (where curated),
   relevant federal and state bills, federal lobbying disclosures for their members, and upcoming
   election dates. The national map remains available through "Explore". Signing up asks for an
   email and reuses the saved location; more detail (street address for precinct-level updates)
   is requested later.
4. Confirmed users receive election reminder emails and staff email campaigns, with
   consent records and one-click unsubscribe.
5. Infrastructure is defined in Bicep, deployed by GitHub Actions with OIDC, and split
   into `dev` and `prod` environments.
6. The legacy App Service deployment is gone (removed in step 1).

Out of scope for Phase 1: volunteer opportunities, chapters, campaign accounts, impact
tracking, shareable rep images, bill action alerts. Do not build these, but do not make
schema decisions that block them (see "Forward compatibility" below).

## Step index

| Step | File | Summary |
|---|---|---|
| 0 | `plan-step0.md` | This file: decisions, conventions, agent rules |
| 1 | `plan-step1.md` | Record domain/DNS facts, tear down the legacy deployment, monorepo restructure |
| 2 | `plan-step2.md` | Azure resources in Bicep (dev + prod), GitHub OIDC, secrets |
| 3 | `plan-step3.md` | API skeleton, database, local dev, CI/CD, web on Static Web Apps, custom domains |
| 4 | `plan-step4.md` | Move Congress.gov data server-side, rotate the leaked key |
| 5 | `plan-step5.md` | Migrate endorsements and ratings into Postgres and Blob Storage |
| 6 | `plan-step6.md` | Admin authentication, admin shell, endorsements and ratings admin, audit log |
| 7 | `plan-step7.md` | All boundaries (state, congressional, state legislative, county, precinct) in PostGIS from one source manifest; zip/address/device lookup; boundary and basemap tiles; `LocationPrompt` |
| 8 | `plan-step8.md` | Volunteer accounts: email sign-up reusing the saved location, magic links, consent, preferences, event attribution |
| 9 | `plan-step9.md` | Personalized landing page: regional MapLibre map with Explore mode, senators, state legislators, local officials; legacy map removed |
| 9b | `plan-step9b.md` | Bills (federal and state, tracked and sponsored) and federal lobbying disclosures (LDA) on the landing page |
| 10 | `plan-step10.md` | Email pipeline, election calendar, scheduled reminders |
| 11 | `plan-step11.md` | Admin content: articles, notifications, email composer, site settings |
| 12 | `plan-step12.md` | Hardening, QA, launch, runbooks |

Steps must be executed in order (9b runs after 9 and before 10). Each step ends with acceptance criteria; do not start
the next step until all criteria of the current step pass.

## Current state (as of the start of Phase 1)

- Repo: `git@github.com:newamericansystem/americafirstindex.git`, default branch `main`.
- Front end: React 18 + Vite 6, plain JavaScript, single page `src/pages/EndorsedMap/EndorsedMap.jsx`
  rendered from `src/main.jsx`. No router.
- Map geometry: per-state files in `geojson/` (48 states — Alaska and Hawaii are missing; sourced inconsistently,
  see `docs/parking-lot.md`), merged and simplified by `scripts/simplify-geo.js` into `public/geo.json` on
  `predev`/`prebuild`. Replaced by step 7's manifest-driven boundaries and removed in step 9.
  Each feature has `properties.NAME` (district number as a string, at-large = `"1"`) and
  `properties.state` (USPS abbreviation). The map's district key is `"{state}-{NAME}"`, e.g. `TX-23`, `WY-1`.
- Ratings: `public/ratings/house.csv` with columns
  `District,Role,Immigration,Economy,Social,Foreign,Aggregate,Adjustment,Final`.
  CSV district format is `AZ-05` / `WY-AL`; `toMapDistKey()` in `src/data/congress.js` converts to map keys.
- Endorsements: hard-coded `ENDORSED` object in `src/data/endorsements.js`; photos in
  `src/assets/endorsements/{distKey}.{jpg|jpeg|png|webp}`.
- Congress.gov: called directly from the browser in `src/data/congress.js` using
  `VITE_CONGRESS_API_KEY`. **Vite inlines this key into the public bundle — it is leaked.**
- Hosting: GitHub Actions workflow `.github/workflows/main_americafirstindex.yml` builds and deploys
  the whole repo to Azure App Service app `americafirstindex` (slot `Production`) via OIDC.
  `staticwebapp.config.json` exists but has no effect on App Service. All of this is deleted in step 1.
- Hard-coded site copy lives in JSX (e.g., the "Where We're Fighting" intro in `EndorsedMap.jsx`).

## Architecture decisions (binding for all steps)

If a human asks to change one of these, update this section first, then the affected steps.

| Area | Decision |
|---|---|
| Repo layout | Single repo, npm workspaces: `apps/web`, `apps/api`, `apps/jobs`, `packages/shared`, `infra/` |
| Runtime | Node.js 24 LTS everywhere (match the existing workflow). Azure Functions: newest Node version Flex Consumption supports |
| Web | Keep React 18 + Vite + JavaScript. Add `react-router-dom` v6+ for routing. Do not rewrite to TypeScript in Phase 1 |
| API | TypeScript, Fastify 5, `zod` validation, `drizzle-orm` + `drizzle-kit` migrations, `pg` driver |
| Background jobs | Azure Functions (Node v4 programming model, TypeScript) on Flex Consumption: timer + queue + Event Grid triggers |
| Database | Azure Database for PostgreSQL Flexible Server, version 16, extensions `postgis`, `citext`, `pgcrypto` |
| Files | Azure Blob Storage, container `media` (public read via API-issued URLs or public blob access — see step 2) |
| Data placement | See "Where data lives" below |
| Queue | Azure Storage Queues on the jobs storage account |
| Email | Azure Communication Services (ACS) Email; local dev uses Mailpit via an email transport abstraction |
| Geocoding | Azure Maps Geocoding API (`2023-06-01`), Census Geocoder as fallback |
| Boundary sources | Census TIGER/Line for state, congressional, state legislative, and county boundaries (state-official files where a mid-decade map is newer than TIGER); `dra2020/vtd_data` release `v07` (2020 VTDs) as the nationwide precinct baseline, replaced by current statewide files wherever a usable one exists (Texas required; step 7 surveys every state). All listed in `data/boundaries/sources.json` |
| Map rendering | MapLibre GL JS with PMTiles (`pmtiles` protocol) from Blob Storage; street basemap is a self-hosted Protomaps (OpenStreetMap) U.S. extract. No hosted map-tile vendor |
| Volunteer auth | Passwordless magic links issued by our API; opaque session cookie. No third-party identity provider in Phase 1 |
| Admin auth | Microsoft Entra ID (workforce tenant) app registration with app roles; admin SPA uses MSAL; API validates JWTs with `jose` |
| Front-end hosting | Azure Static Web Apps (Standard) at `https://<DOMAIN>` |
| API hosting | Azure App Service (Linux) at `https://api.<DOMAIN>`. Not a SWA "linked backend" — called directly with CORS + credentials |
| Secrets | Azure Key Vault; App Service / Functions reference secrets with `@Microsoft.KeyVault(SecretUri=...)` app settings |
| Observability | Application Insights (workspace-based) + Log Analytics |
| IaC | Bicep in `infra/`, deployed by GitHub Actions with OIDC federated credentials |
| Environments | `dev` and `prod`, each in its own resource group |
| Region | `<AZURE_REGION>` = `westus2`. Changed from `centralus` in step 2: this subscription can only create App Service plans in `westus2`, `westus3`, and `westcentralus`, and `westus2` is the one that also hosts Static Web Apps, Maps, Flex Consumption, and Postgres Burstable |

Why the API is called directly instead of as a SWA linked backend: linked backends put
App Service Easy Auth in front of the API, which conflicts with our own bearer-token
admin auth and cookie sessions. A dedicated `api.` subdomain is portable and standard.
`<DOMAIN>` and `api.<DOMAIN>` are the same site, so `SameSite=Lax` cookies work.

## Where data lives

| Kind of data | Examples | Source of truth | How browsers get it | Who changes it |
|---|---|---|---|---|
| Editorial content | Endorsements, ratings, articles, notifications, elections, local officials, site text | Postgres content tables (`draft`/`published`/`archived`) | Public API routes | Staff, in the admin panel (steps 6, 9–11) |
| Synced public data | Members of Congress, federal and state bills, state legislators, FEC committee names, LDA filings | Postgres, filled by scheduled jobs | Public API routes | Jobs; never edited by hand (staff only review lobbying matches) |
| Reference geometry | State, congressional, state legislative, county, and precinct boundaries | PostGIS `boundaries` table, loaded from the sources in `data/boundaries/sources.json` | The visitor's own boundaries: simplified GeoJSON from `/v1/boundaries/:type/:key` (immutable per `boundaries.version`). Explore mode: one content-addressed `boundaries.pmtiles` published from PostGIS to the `media` container (setting `map.tiles`). Basemap: `basemap.pmtiles` in `media` (setting `map.basemap`) | Developers, through a PR plus the boundaries runbook. Not editable in the admin panel |

Rules that follow from this:
- The web bundle contains code, styles, and site chrome only. No content data, ratings, photos, or map geometry
  ship inside it once step 7 is done.
- Never store a reference to "the current incumbent" in content tables. Derive it at read time from the current
  member for the district (`members.is_current`), so resignations, vacancies, and new terms need no content edits.
- Geometry for browsing (Explore mode) is never served per request from Postgres: publish tiles and let browsers
  fetch only what's visible. The per-boundary API route is for the handful of shapes around one visitor, cached immutably.
- A personalized page loads only the visitor's own boundaries plus basemap tiles; national layers load only when the
  visitor explores.

## Placeholders that require human input

Before step 2, ask the human for these values and record them in
`docs/phase-1/values.md` (create it; do not commit secrets there — names and IDs only).

| Placeholder | Meaning |
|---|---|
| `<DOMAIN>` | Public apex domain, e.g. `americafirstindex.com` |
| `<AZURE_REGION>` | Azure region for all resources |
| `<SUBSCRIPTION_ID>` | Azure subscription to deploy into |
| `<TENANT_ID>` | Entra tenant for admin sign-in and OIDC |
| `<GITHUB_REPO>` | `newamericansystem/americafirstindex` |
| `<ADMIN_EMAILS>` | Staff who should receive the Admin role initially |
| `<MAIL_FROM_DOMAIN>` | Sending domain for email, recommended `mail.<DOMAIN>` |
| `<ORG_POSTAL_ADDRESS>` | Physical mailing address required in bulk email footers (CAN-SPAM) |
| `<DNS_PROVIDER>` | Where DNS for `<DOMAIN>` is managed (Azure DNS, Cloudflare, registrar, ...) |

## Naming conventions for Azure resources

`{env}` is `dev` or `prod`. `{suffix}` is a 4–6 character lowercase string generated once
(`uniqueString(subscription().id)` truncated) for globally unique names.

| Resource | Name |
|---|---|
| Resource group | `rg-afi-{env}` |
| Log Analytics workspace | `log-afi-{env}` |
| Application Insights | `appi-afi-{env}` |
| Key Vault | `kv-afi-{env}-{suffix}` |
| PostgreSQL Flexible Server | `psql-afi-{env}-{suffix}` |
| Database | `afi` |
| Storage account (media + queues + functions) | `stafi{env}{suffix}` |
| App Service plan | `asp-afi-{env}` |
| API web app | `app-afi-api-{env}-{suffix}` |
| Function app | `func-afi-jobs-{env}-{suffix}` |
| Static Web App | `stapp-afi-{env}` |
| Communication Services | `acs-afi-{env}` |
| Email Communication Service | `ecs-afi-{env}` |
| Azure Maps account | `maps-afi-{env}` |
| User-assigned identity for GitHub deploys | `id-afi-github-{env}` |

## Coding conventions

- District keys everywhere use the map format `"{STATE}-{N}"` with at-large = `1`
  (e.g. `TX-23`, `WY-1`). Put the conversion helpers (`toMapDistKey`, `parseDistKey`,
  state FIPS ↔ USPS maps) in `packages/shared` and import them from web, API, and jobs.
- API routes are prefixed `/v1` (public) and `/v1/admin` (admin). JSON only. Errors use
  `{ "error": { "code": "string", "message": "string" } }`.
- All request bodies, query strings, and env vars are validated with `zod`.
- Database tables use `snake_case`, primary keys are `uuid` (`gen_random_uuid()`) unless a
  natural key is clearly better (e.g., `bioguide_id`). Every table has `created_at` and
  `updated_at` (`timestamptz`, default `now()`).
- Content tables (endorsements, articles, notifications, elections, settings) have a
  `status` column (`draft` | `published` | `archived`) and are only returned by public
  endpoints when `published`.
- Every admin write goes through a single `audit()` helper that records actor, action,
  entity, entity id, and a JSON diff.
- Match the style of existing code in `apps/web`: plain JS, function components, CSS files
  per page, no CSS framework.
- Write tests with Vitest. Database integration tests run against a `postgis/postgis:16-3.4`
  container (Testcontainers or docker compose).
- Never commit `.env` files or secrets. Commit `.env.example` files with every variable name.

## Forward compatibility (do not build yet, but do not block)

- Users will later belong to organizations (chapters, campaigns) with roles. Keep the
  `users` table free of org-specific columns; roles for volunteers will live in a join table.
- Volunteer opportunities will need PostGIS points and distance search. Enable PostGIS now
  and use SRID 4326 for all geometry.
- Email audiences will later include organization membership. Build the audience filter as
  a composable JSON structure (step 11), not hard-coded options.

## How an agent should execute a step

1. Read the step file fully. Read the files it references before editing them.
2. Create a branch `phase1/step-{N}-{short-name}` from up-to-date `main`.
3. Work through the tasks in order. Check off each `- [ ]` in your working notes, not in this file.
4. When a task is marked **HUMAN**, stop and ask the human to perform it, giving exact
   instructions (commands, portal steps, DNS records). Resume only after confirmation.
5. Run the step's verification commands. Fix failures before proceeding.
6. Open a pull request into `main` titled `Phase 1 Step {N}: {title}` with a summary and
   the acceptance checklist. Do not merge without human approval unless told otherwise.
7. After merge, confirm the deployment (where applicable) and record any new resource
   names or IDs in `docs/phase-1/values.md`.

## Legal and compliance guardrails (apply to every step)

- Email: only send to addresses that completed double opt-in. Every non-transactional
  email includes the organization's postal address, a visible unsubscribe link, and
  `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers.
- Do not build SMS in Phase 1 (TCPA consent requirements are out of scope).
- Store the minimum personal data: email, zip, resolved district IDs, consent records.
  Do not persist full street addresses or device coordinates — geocode, resolve districts, discard them. The browser
  stores the same minimum (zip and boundary keys).
- Data licenses: credit the U.S. Census Bureau, OpenStreetMap contributors (ODbL), and Dave's Redistricting
  (`dra2020/vtd_data`, CC BY-SA 4.0) on the map. Published derivatives of the DRA data (the boundary tiles) are offered
  under CC BY-SA 4.0, and that data is never sold.
- Lobbying data: say "reported lobbying on", never "supports" or "opposes". Never use FEC individual-contributor
  names for solicitation or outreach.
- Provide account deletion (step 8). Deletion must remove personal data, not just flag it.
- Before launch (step 12), the human should obtain a political-law review of the email
  program and the endorsement disclaimers ("Paid for by..." if applicable).
