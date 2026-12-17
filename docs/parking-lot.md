# Parking Lot

Open items that are not yet scheduled into a step plan. When an item is scheduled, note the step here; delete the
entry once that step is merged.

## Map supports only U.S. House districts

**Scheduled:** step 7 loads state, state senate, state house, county, and precinct boundaries; step 9 shows them in
the personal view and as Explore-mode layers.

The map renders congressional districts only. It needs layers (or a selector) for U.S. Senate (statewide),
state senate, state house, county, and precinct.

## Boundary files were sourced inconsistently

**Scheduled:** step 7 replaces them with `data/boundaries/sources.json` (TIGER/Line for districts and counties, DRA
`v07` for precincts) normalized into one schema; step 9 deletes `apps/web/geojson/`.

Recorded 2026-12-13 from inspecting `apps/web/geojson/`:

- 43 state files are Dave's Redistricting App (DRA) district exports: properties `id`, `NAME`, plus DRA
  statistics (`TotalPop`, `PopDevPct`, `DemPct`, `RepPct`, `WhitePct`, ...).
- The five at-large states (DE, ND, SD, VT, WY) have only `id` and `NAME`; they were produced differently.
- Illinois carries extra styling properties (`text-color`, `text-size`).
- Alaska and Hawaii are missing.

`dra2020/vtd_data/2020_VTD` contains precincts (VTDs) only, not congressional or legislative districts, so district
layers come from Census TIGER/Line instead.

## Current precinct boundaries from county files

**Partly scheduled:** step 7 surveys every state and loads current statewide precinct files where usable
(`data/boundaries/precinct-survey.md`). States without one stay on the DRA 2020 baseline; adding county-level files
for priority states remains unscheduled.

## State lobbying disclosure

Step 9b covers federal LDA filings only. State lobbying registrations and reports differ by state; evaluate per
priority state (Texas Ethics Commission first).

## Local ordinances and bills

No national source exists. Options: per-city legislative systems (e.g. Legistar APIs), or staff-curated items using
the tracked-bills editor with a `local` jurisdiction.

## Personalized email content

Precinct chair openings, congressional caucus and committee updates, nearby volunteer opportunities and clubs, state
legislature bill digests, and scheduled newsletters. The data and audience fields exist after steps 7–11; each email
type needs its own content source and schedule.

## Shared rate-limit store for auth routes

Recorded 2026-12-17 (step 8). Sign-up, sign-in, email-change, and lookup limits use `@fastify/rate-limit`'s
in-memory store, which is per instance. That is fine for the single API instance today; before scaling the API out,
move the store to Redis or Postgres so the per-IP and per-email limits hold across instances.
