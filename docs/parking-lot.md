# Parking Lot

Open items that are not yet scheduled into a step plan. When an item is scheduled, note the step here; delete the
entry once that step is merged.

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

## Unmatched state legislative districts: New Hampshire and Maine

Recorded 2026-12-18 (step 9 data check). Dev matched 7,258 of 7,327 legislators to a district (99.1%). Of the rest:

- **New Hampshire House, about 55 legislators.** Most hold floterial seats ("Rockingham 33", "Strafford 20"): districts
  laid over several regular ones, which TIGER's `sldl` file does not include, so there is no boundary to point at. They
  stay unmatched (no outline, and not listed under "who represents you") until we add floterial boundaries, e.g. by
  unioning the regular districts each one covers.
- **Maine House, 2 seats:** the Passamaquoddy Tribe and Houlton Band of Maliseet Indians non-voting representatives,
  who have no geographic district. Leave them unmatched.

Massachusetts' mismatches are fixed by overrides in `data/boundaries/sld-overrides.json`.
