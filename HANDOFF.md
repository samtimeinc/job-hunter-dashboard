# HANDOFF — Job Tank & Dashboard

> Current state for the next agent (human or otherwise) picking this up.
> Last verified working: **2026-11-28** (the 2026-11 retarget). Read before touching anything.

---

## 0. TL;DR

- ✅ **Repurposed 2026-11-27/28** (approved vision): one producer, one tank,
  two thin consumers. The app now harvests **early-career IT roles in
  Washington State** — no software-engineer targeting survives anywhere
  (code, Neon settings store, or tank rows).
- ✅ **Producer** — ONE daily cron scan (`.github/workflows/scan.yml`,
  20:00 UTC) writing to Neon. Re-enabled 2026-11-28 after GitHub
  auto-disabled it for repo inactivity (~60 days idle since 2026-08-13) —
  if scans stop, check Actions for `disabled_inactivity` first.
- ✅ **Weekly cleanup** — `.github/workflows/cleanup.yml` (Mon 08:00 UTC =
  Mon 00:00 PST; drifts to Sun 23:00 local during PDT — GitHub cron is
  UTC-only) runs `npm run prune:expired`: hard-deletes rows whose published
  `closes_at` has passed plus rows older than 180 days (posted_at, falling
  back to first_seen_at). On-demand equivalent: the dashboard 🧹 Cleanup
  button → `POST /api/jobs/cleanup` (SCAN_SECRET-gated). Both share
  `cleanupExpiredJobs()` in `server/src/db/queries/cleanup.ts`. Complements
  the per-scan `deactivateStaleJobs(60)` soft-expire — that hides >60d rows,
  the weekly cleanup deletes them at 180d.
- ✅ **Consumer 1 (human)** — dashboard is a 3-way toggle (Best fits /
  Closing soon / Hidden, persisted in localStorage) filling a 4×4 grid with
  16 cards of the chosen category. Best fits + closing soon come from
  `GET /api/panels` (PANEL_SIZE=16; mechanical harvest-criteria score with an
  explainable breakdown; real `closesAt` soonest-first with honest "longest
  posted" backfill — never a fake "expires tomorrow"). The Hidden tab lists
  ALL hidden rows via `GET /api/jobs?visibility=hidden` (most recently hidden
  first) with ↺ restore on each card; `hiddenCount` on `/api/jobs/stats`
  powers the toggle's count badge. Card actions (✕ hide / ↺ restore) confirm
  via an in-card slide-in panel, not native confirm().
- ✅ **Consumer 2 (agent)** — `/api/agent` **v2** (key-gated REST + MCP
  stdio): `newSince`, eligibility bucket, career-stage seniorities,
  `sort=closing_soon`, and the `POST /jobs/:id/ack` "reviewed by agent"
  stamp. OpenAPI 2.0.0 served live + checked in at `openapi/agent.json`.
- ⛔ **Tracker REMOVED** — no `application_trackers` table, no statuses, no
  tracker routes/tools. The tank NEVER applies to jobs and NEVER records
  application statuses; `acknowledgedAt` is the shared "reviewed" stamp.
- ✅ **Green baseline 2026-12-17**: `npm run typecheck` + root
  `npx tsc -p tsconfig.json --noEmit` + `npm run lint` + `npm run build` +
  `npm test -w server` (**143 tests, 10 files** — vitest is pinned to `src/`
  via `server/vitest.config.ts` so dist/ artifacts don't double-register).

---

## 1. Ops state as of 2026-11-28 (verified live)

- **Neon**: alive; `DATABASE_URL` secret works.
- **Credentials**:
  - Remotive ✅ · Adzuna ✅ (fix: single geo query + `what_or` — the old
    13-parallel-location query tripped 429s) · USAJOBS ✅ (fix: one query
    per keyword — a space-joined keyword list ANDs to nothing).
  - **Active Jobs DB (RapidAPI) ⚠️ monthly quota exhausted** — subscription
    is ACTIVE (user confirmed BASIC on the marketplace). The 429 body
    (surfaced in scan logs since 2026-11-28) reads "exceeded the MONTHLY
    quota for Jobs on your current plan, BASIC": the quota counts ROWS, and
    the first two IT-retarget scans pulled 100 rows each — the broad
    IT keyword OR matches far more per scan than the old SWE keywords did.
    `limit=8`/scan + `ai_experience_level=0-2` now keep a day under the
    whole month's cap (~240/30 scans); access resumes at the next monthly
    reset (subscription anniversary — check Usage on the plan page).
  - **The Muse — removed.** Its public jobs API was retired (Cloudflare
    challenge + every endpoint 404s). Hacker News "Who is hiring?" also
    removed (SWE-only by format).
- **Tank**: purged 2026-11-28 (`purge-legacy-tank` deleted 2,430 SWE-era
  rows); schema migrated (`db-push` added `closes_at` +
  `location_eligibility`, dropped `description_html` + trackers).
- **Run history gotcha**: runs #68–#73 (Oct 2026) flapped
  success/failure — that was the numeric-`requisitionId` crash, fixed in
  `6e6dc8b` (coerce ids + per-source persist isolation). If a scan fails
  now, per-source errors appear in the log instead of a bare fatal.

## 2. Where targeting lives (all three, or it's not really retargeted)

1. **Code** — `server/src/scrapers/targets.ts` (WA employer watchlist),
   `eligibility.ts` (WA radius/exclusion city lists + IT seniority bands +
   `EXCLUDED_SENIORITY` gate), `types.ts` (`passesLocationFilter`), scraper
   query semantics (Adzuna `what_or` + the WA→Seattle+80 km geo override in
   `adzunaGeoQuery()`, USAJOBS per-keyword, Remotive
   customer-support+devops categories, Active Jobs DB title OR-expression).
2. **Neon settings store** — keywords + locations are runtime data the scan
   reads every run. Reset via the `reset-targeting` maintenance task;
   editable at runtime via ⚙ Settings (`PUT /api/settings`). Current
   values: 17 keywords — the 15 IT families + `QA automation` / `SDET`
   (added 2026-12, kept FIRST in the list: JSearch only queries the head —
   see jsearch.ts `buildQuery`); locations `["Washington", "Remote"]`.
3. **Tank rows** — purged via `purge-legacy-tank`; out-of-area inserts are
   blocked by the location filter going forward.

## 3. Outstanding work, prioritized

### P2 — New WA-government/edu adapters (declared, not wired)

`TargetCompany['career']` already accepts `neogov | icims | uwhires`, and
the orchestrator skips them cleanly until wiring exists. Biggest wins:

- **UWHires** (`uwhires.admin.washington.edu`) — UW staff portal; posts close
  on real dates → populate `closesAt`.
- **NeoGov / governmentjobs.com** — City of Seattle, King County, WA state
  agencies; closing dates published (feeds "closing soon" honestly).
- **iCIMS** tenants among WA employers.
- Method: probe for JSON endpoints first (the ATS cheat-sheet approach from
  the old build), fall back to a Playwright adapter only if there's no API.

### P3 — Active Jobs DB re-subscription (user action)

The RapidAPI key works but the Active Jobs DB subscription 429s. Either
re-subscribe or accept the source stays dark.

### P3 — Panel score tuning

`scoreFit()` in `server/src/db/queries/panels.ts` is intentionally
mechanical. If best-fits look off, tune weights there (it's explainable by
design — keep the breakdown honest rather than hiding it).

### P2 — Amazon Playwright adapter re-verification

The amazon.jobs adapter is the one verified in-house portal (kept per the
vision, retargeted via keywords). It only runs locally (`npm run scan` with
Playwright) — Actions sets `SKIP_PLAYWRIGHT=1`. If Amazon's DOM changed,
re-derive selectors before trusting it.

### ⛔ Explicitly NOT to do (unchanged)

- Do NOT re-enable the Microsoft / Starbucks / Google Playwright adapters
  without re-deriving their live DOM selectors (per agents.md).
- Do NOT write a "deploy to Vercel" Action — Vercel owns deploys. The
  maintenance workflow is tank ops, not deploys; don't widen its allowlist
  into arbitrary script execution.
- Do NOT hand-edit `db/migrations/` — `db:generate` / `db:push` only.
- Do NOT reintroduce application tracking in any form (statuses, tracker
  tables, "applied" flags) — status tracking lives outside this app. The
  only writes are scan upserts, hide/unhide, and the ack stamp.
- Do NOT put resume/profile/personal data in this repo, the DB, or API
  responses — the repo and Vercel app are PUBLIC.

## 4. Common commands + gotchas

See `README.md` for commands and the stack table. Gotchas that survived the
retarget:

- The workspace `typecheck` script does NOT cover `api/` serverless entries —
  run `npx tsc -p tsconfig.json --noEmit` before pushing anything under `api/`.
- `server/scripts/*.ts` reach `.env` at the monorepo root; in this workspace
  there is no `.env`, so DB-touching scripts run via the maintenance
  workflow (secrets live only on Actions).
- Source payloads occasionally ship numbers where the contract says string
  (USAJOBS `PositionID`, `UserArea.Details`). Everything id-like is
  String()-coerced at scrapers + orchestrator chokepoint; keep new scrapers
  doing the same.
- date-fns everywhere; never Moment.
- Location filter has ONE source of truth pair (types.ts permissive +
  eligibility.ts strict) sharing the same city lists — don't fork the lists.
- Adzuna's US geocoder resolves `where=Washington` to **Washington, DC**
  (its biggest "Washington" bucket). WA tokens go through `adzunaGeoQuery()`
  → Seattle + 80 km instead (2026-12: the token was feeding the tank DC
  help-desk rows). Separately, `passesLocationFilter` vetoes a flag-only
  "remote" claim when the location string itself names an out-of-radius
  place — description-derived remote flags said "remote" about every DC
  on-site row. Only a location that itself says "remote" ("Remote —
  Washington, DC" = US-remote, DC HQ) bypasses that veto.
- Place-name matching yields to explicit state evidence: `isWaRadiusLocation`
  skips a radius-token match when the string carries non-WA state evidence
  (`hasNonWaUsStateEvidence`) — "Buckley AFB, Colorado" used to match the
  Buckley, WA town token and ship as `eligible` (a live card bug, 2026-12).
  Truly-unique names (Seattle, Tacoma, Tukwila, …) survive that guard so
  strings like "Virginia Mason Hospital, Seattle" still match; the remaining
  known namesakes joined `AMBIGUOUS_RADIUS_NAMES` (Bellevue NE, Redmond OR,
  Kirkland QC, …).
