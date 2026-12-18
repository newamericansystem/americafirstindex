# Phase 1 — Where steps 7–10 stand, and next steps (2026-12-18)

Steps 7, 8, 9, 9b and 10 are merged on `main` (PRs #15–#33) and deployed to dev and prod by `deploy.yml`. This page
reconciles what the step sessions reported with what is live, lists every open item for dev and prod, and sets the
order of work before step 11. Each item says what to do, who does it (**AGENT**, or **HUMAN** for decisions,
approvals and editorial work), where, and how to check it.

## What is live (checked 2026-12-18 against the public API)

| | Dev | Prod |
|---|---|---|
| Code | `main` through #33 | `main` through #33 |
| Flags (`/v1/config`) | `signup`, `myDistrict` on | all off: prod shows the national map with no location prompt |
| Boundaries and tiles | loaded, verified | loaded (246,969 precincts), tiles and basemap published; last `boundaries-verify` failed on an Open States timeout, which code merged since (#27) reports as a warning |
| House ratings (`/v1/ratings/house`) | 219 districts | **none**: `seed-legacy` never ran in prod (step 5) |
| Endorsements | 1 | none (by design: staff enter them, step 5) |
| State legislators | synced (99.1% matched) | **none**: the weekly sync has not run yet (next timer: Monday 10:00 UTC) |
| Terms and Privacy (`page.terms`, `page.privacy`) | placeholder text | **missing**: sign-up can't be turned on |
| Elections | TEST data only | none (by design: staff enter them) |
| Email pipeline | delivery and bounce events verified | secret loaded, 15 functions registered, Event Grid subscription in place |
| DMARC | — | present at the root (`p=quarantine`), covers `mail.` (the "missing" note in `values.md` is out of date; PR #34 corrects it) |

## Code fixes in this PR

Found by comparing the code with `plan-step9.md` and `plan-step10.md`:

- **Email could be lost or sent twice.** A database error after a message was claimed left it in `sending` forever;
  a crash between the ACS call and the status update did the same; and every retry used a new ACS operation id, so
  a retry after a network error could deliver a second copy. Now the claim is given back on any unexpected error,
  `requeueStale` (hourly, with `scheduleReminders`) recovers rows stuck in `sending` for 15 minutes (failing them
  after 5 attempts), and the ACS operation id is the `email_messages` row id.
- **One-click unsubscribe answered 400** for a missing or over-long token. It now answers 200 like any other bad
  token. A missing `UNSUBSCRIBE_SECRET` still answers 503 on purpose: that is our misconfiguration, and a 200 would
  tell the reader they were unsubscribed.
- **Changing a published election's date left Election Day on the old date**, so reminders and the `.ics` used it.
  The `election_day` deadline now follows `electionDate`; a deadline list or a publish with a mismatched Election Day
  is refused.
- **Yesterday's election showed "Today"** on the landing page (the API keeps an election listed until the day ends in
  Hawaii). It now shows "Ended".
- **Account deletion could leave an earlier address in the email log.** Account emails now record the user id, so
  deletion clears mail sent to addresses the user changed away from.
- **The TEST-election seed ran unless `APP_ENV=prod`.** It now runs only with `APP_ENV=local` or `dev` (run it
  against dev with `APP_ENV=dev`).
- **A signed-in user whose stored districts were replaced by a boundary reload got a 400** and silently saw the
  national map. The API now drops the stale keys, shows what it still can, and returns
  `location.needsReconfirm: true`; the page shows the "District maps changed" banner with a Confirm link.
- The landing page no longer sends the ZIP code and precision with anonymous `/v1/my-district` requests (keys only),
  so ZIP codes stay out of request logs and the response cache isn't split by them.
- Admin toasts no longer promise "map colors" (the map has none since PR #26).
- **New Ops task `run-job`** starts a jobs-app timer function now (Functions admin API, master key read by the deploy
  identity), so prod data can be backfilled without waiting for a schedule. The function runs with its own app
  settings; its result is in Application Insights.

## Open items, in order

### 1. Prod data backfill (unblocks every later prod check)

| # | What | Who | Where | Check |
|---|---|---|---|---|
| 1.1 | Try the new task in dev first: Ops → `dev`, `run-job`, job `heartbeat` | AGENT (dev needs no approval) | GitHub Actions | The run answers 202; App Insights shows a `heartbeat` trace |
| 1.2 | Seed the initial House ratings in prod: Ops → `prod`, `seed-legacy` | AGENT starts it, **HUMAN** approves the prod environment | GitHub Actions | `curl https://api.americafirstindex.us/v1/ratings/house \| jq '.ratings\|length'` ≈ 219 (same as dev) |
| 1.3 | Sync state legislators in prod now: Ops → `prod`, `run-job`, `syncStateLegislators`; then `syncLegislatorPhotos`, then `syncStateBills` | AGENT starts, **HUMAN** approves | GitHub Actions | `/v1/my-district?state=TX&cd=TX-37&sldu=TX-U-14&sldl=TX-L-49` on prod shows the state senator and representative; photos load |
| 1.4 | Backfill 9b data in prod: `run-job` `syncMemberCommittees`, then `syncLda` | AGENT starts, **HUMAN** approves | GitHub Actions | Admin → Lobbying matches lists candidates; step 9b's ≥ 90% committee check (below) |
| 1.5 | Re-run `boundaries-verify` in prod | AGENT starts, **HUMAN** approves | GitHub Actions | Run passes (Open States timeouts are warnings now) |

### 2. Dev checks still open in the step plans

| # | What | Who | Where | Check |
|---|---|---|---|---|
| 2.1 | Lighthouse mobile ≥ 85 (performance and accessibility) on `/`, with and without a saved location | AGENT | Chrome DevTools Lighthouse against the dev site | Tick `plan-step9.md` Verification, with the scores |
| 2.2 | Step 9 acceptance criteria (four boxes) | AGENT, after 2.1 | Dev site | Tick `plan-step9.md` Acceptance |
| 2.3 | Step 9b data checks: ≥ 90% of members have an FEC committee; five members' LD-203 matches against lda.gov; five Texas legislators' sponsored bills; Open States bulk-file column names | AGENT runs the queries; **HUMAN** confirms the five-member spot checks | Dev database (read-only queries), lda.gov | Tick `plan-step9b.md` Verification |
| 2.4 | Step 10 Gmail "Show original" on a dev reminder: SPF/DKIM/DMARC pass, unsubscribe shown in the header | **HUMAN** (5 minutes) | Gmail | Tick `plan-step10.md`; steps in `docs/runbooks/email-deliverability.md` (PR #34) |
| 2.5 | Try the new admin pages that only have component tests: Local officials, Tracked bills, Lobbying matches, Elections, Email log | **HUMAN** (Editor/Mailer roles) | Dev admin | Create, edit, publish and archive one of each; report anything broken |
| 2.6 | After this PR deploys to dev: run `scheduleReminders` via `run-job`, confirm no rows stay in `sending` | AGENT | Ops, dev database | `SELECT count(*) FROM email_messages WHERE status = 'sending' AND updated_at < now() - interval '15 minutes'` = 0 |

### 3. Decisions and content before prod launch (HUMAN)

| # | What | Where | Then |
|---|---|---|---|
| 3.1 | Real Terms of Service and Privacy Policy text | Give the text to an agent, or an Admin enters it | AGENT writes a migration setting `page.terms` / `page.privacy` (and bumps `policies.versions`); prod sign-up needs it |
| 3.2 | Contact address for "Know your local officials? Tell us" | Choose a team mailbox | AGENT adds a migration for `contact.localOfficialsEmail` (the link is hidden until it exists) |
| 3.3 | Postal address in email footers: migration 0016 seeds `5900 Balcones Drive Suite 23684, Austin TX 78731` — confirm it is the organization's mailing address | Reply yes, or give the right one | AGENT changes the seed if needed (CAN-SPAM requires a valid postal address) |
| 3.4 | Official voter-info URL per state (`states.voterInfoUrls`, seeded `{}`) | Approve a list of official state election pages | AGENT writes the migration from the approved list (never from memory) |
| 3.5 | Real election dates | Editors enter them in prod admin (one by one, bulk create or CSV) — never by an agent from memory | Coverage panel on `/admin/elections` shows no gaps for the next 180 days |
| 3.6 | Staff-written tracked-bill summaries and positions; political-law review of bills and lobbying presentation (step 12) | Editors; counsel | Tick `plan-step9b.md` |
| 3.7 | New Hampshire floterial House seats (~55 legislators unmatched) | Decide: leave unmatched, or build floterial outlines by unioning the regular districts they cover | See `docs/parking-lot.md`; an agent can build the union approach once decided |
| 3.8 | Basemap style: the map uses Protomaps' **dark** flavor; the plan asked for grayscale or light | Confirm dark is intended, or ask for grayscale | AGENT notes it in `plan-step9.md`, or switches the flavor |
| 3.9 | DMARC reports go to GoDaddy's collector; point `rua` at a mailbox the team reads; add Google Postmaster Tools | GoDaddy DNS, Google | `docs/runbooks/email-deliverability.md` (PR #34) |
| 3.10 | Turn on `signup`, then `myDistrict`, in prod | Admin, after 1.x, 3.1–3.4 | Prod `/v1/config` shows them on; walk the step 8 and step 9 manual checks on prod |

### 4. Housekeeping

- Merge PR #34 (step 10 docs: election-data how-to, deliverability runbook; CI green).
- Close PR #9 (TX-23 vacant): it edits the hard-coded `endorsements.js` that step 5 replaced with the API; vacancy
  is now handled from `members` data.
- Plan-step9 deviations to record: Senate endorsements are returned as a separate `senateEndorsements` list instead of on each
  senator (endorsements carry no Senate class); the district-name matcher is `tools/boundaries/src/sld-name-map.ts`.
- Remove stale local worktrees under `.claude/worktrees/` (their branches are merged) and the old
  `apps/web/dist/` build folder, which still contains `geo.json`.

### 5. Known gaps left for later (not blocking)

- Local officials' publish/unpublish/archive have no stale-edit check (only PATCH does), same as endorsements.
- Email log stats always cover the last 30 days; the page has no date range inputs yet.
- An amended LD-203 report that removes every item doesn't mark the earlier report superseded (step 9b note).

## After this: step 11

Step 11 (campaigns, targeted notices, site settings editor) builds on the step 10 pipeline. A settings editor would
remove items 3.2–3.4 from the agent's queue, since staff could then set those values themselves.
