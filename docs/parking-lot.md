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

## Real election dates (step 10 calendar)

Recorded 2026-12-18. Step 10 shipped the election calendar, the landing-page "Upcoming Elections" section and the
reminder emails, but no election data: nothing reaches users until staff publish elections. Dates must come from each
state's official election calendar (secretary of state or state election board). Agents must not invent or "fill in"
dates from memory; an agent may draft a CSV from official pages a human names, which an Editor reviews before committing.

| Task | Where | Who | Notes |
| --- | --- | --- | --- |
| Enter elections one by one | Prod admin: `https://americafirstindex.us/admin/elections` → **New election** | **HUMAN** (Editor role) | One row per election, with its deadlines (registration, absentee request, mail ballot return, early voting start and end). **Publish** stays disabled until **Source URL** (the official page the dates were checked against) is set. Election Day is added automatically on publish. |
| Enter many at once | Prod admin: **Elections → Import CSV** (`/admin/elections/import`) | **HUMAN** (Editor) uploads; an agent can draft the file | One CSV row per deadline. Columns: `state, election_name, kind, election_date, cycle, deadline_kind, deadline_date, time_note, info_url, source_url` (`cycle`, `time_note`, `info_url`, `deadline_kind`, `deadline_date` optional). **Preview** shows errors by line number before **Commit**. `kind` is one of `primary, primary_runoff, general, general_runoff, special, municipal, other`. |
| Same dates in several states | **Elections → Bulk create…** | **HUMAN** (Editor) | For example the federal general election date across all states; deadlines still differ per state and are added afterwards. |
| District-only elections (special or local) | **New election**, scope **Districts** | **HUMAN** (Editor) | Needs boundary keys (cd, sldu, sldl, county or vtd) so only voters in those districts see the election and get reminders. |
| Find gaps | **Coverage** panel at the bottom of `/admin/elections` | **HUMAN** (Editor) | Lists states with no published election in the next 180 days. |
| Try it outside prod first | Dev admin, or `npm run seed:test-elections -w @afi/api -- TX` locally | Agent can run locally | The seed script makes clearly labeled TEST elections and refuses to run against prod. |

Suggested order: the 2027 statewide primaries and the November 2027 general (or the 2028 cycle) in priority states
first, then the rest; check **Coverage** monthly.

## Per-state official voter info links

Recorded 2026-12-18. Each election card has an **Official voter info** button. Its link is, in order: the election's
own **Info URL** (if the Editor set one), else the state's entry in the site setting `states.voterInfoUrls`, else
`https://vote.gov/`. The setting is a JSON object keyed by state code, for example
`{"TX": "https://www.votetexas.gov/", ...}`; step 10 seeded it as `{}`, so every
card currently falls back to vote.gov (or the per-election Info URL).

- **There is no admin page for site settings yet**, so staff cannot edit this one themselves. Until there is, either
  set **Info URL** on each election (works today, in the election editor), or have the 50 (plus DC) links written by a
  migration: a human supplies or approves the list of official URLs, an agent writes `UPDATE site_settings SET value =
  '<json>' WHERE key = 'states.voterInfoUrls'` as a new numbered migration in `packages/db`, and it reaches prod with
  the normal Deploy (prod deploy needs reviewer approval).
- Agents must not choose the URLs from memory: each must be the state election authority's own page, confirmed by a
  human or checked live against the page.
- Longer term: a small Admin-only "Site settings" editor (list, edit JSON, audited) would let staff change this and
  `reminders.schedule` / `email.footer` without a deploy.
