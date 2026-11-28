# Job Tank & Dashboard

Personal job-harvesting **tank** with two thin consumers. One daily scan
harvests **early-career IT roles in Washington State** into Neon Postgres;
the human dashboard shows exactly two panels, and an external AI agent pulls
candidates through the key-gated `/api/agent` surface (REST + MCP stdio).

> **The dashboard never applies to jobs and never records application
> statuses.** Aggregator rows are LEADS — employer/ATS-posting URLs are
> canonical, and live-posting verification is the agent's job downstream.

Repurposed 2026-11-27 from the original React/Node/TypeScript SWE harvest —
all legacy SWE targeting was removed from code, the runtime settings store,
and the tank itself (see "Retarget" below).

---

## ✨ How it works

```
[GitHub Actions daily cron]  ← the ONE producer (scan.yml, 20:00 UTC)
  │  aggregator APIs (Remotive, Adzuna, Active Jobs DB, JSearch, USAJOBS)
  │  + direct ATS scrapers (Greenhouse/Lever/Ashby/Workday templates,
  │    verified Amazon Playwright adapter; NeoGov/iCIMS/UWHires pending)
  ▼
[Neon Postgres "tank"]        idempotent upserts, 60-day auto-deactivation
  │
  ├── [Consumer 1: human]     tabbed dashboard — a 3-way toggle (Best fits /
  │                             Closing soon / Hidden) fills a 4×4 grid with
  │                             16 cards of the chosen category:
  │                             • Best fits (mechanical harvest-criteria score)
  │                             • Closing soon (honestly labelled)
  │                             • Hidden — every hidden row, restorable
  └── [Consumer 2: agent]     GET /api/agent (key-gated REST + MCP stdio)
                                filters: newSince, eligible, seniorities,
                                sort=closing_soon · ack endpoint for "reviewed"
```

### Target (2026-11)

- **Role families** — helpdesk/service desk, IT/technical/desktop support,
  network tech/admin, system administrator, security/cybersecurity analyst,
  NOC tech, IT operations. **Entry / early career (0–3 comparable years)** —
  senior/lead/principal/staff/architect/manager/director rows are rejected at
  insert by the seniority gate. A preferred cert in a non-senior posting is
  kept (it lives in the description, not the band).
- **Location** — Washington State only. On-site/hybrid must sit within ~50
  driving miles of Tukwila, WA (city allowlist in `eligibility.ts`).
  Tri-Cities (Richland/Kennewick/Pasco) are explicitly excluded for
  on-site/hybrid, as are Spokane/Yakima/Bellingham/Vancouver-WA/etc. Remote
  accepted unless it carries a non-US signal (agent-facing eligibility marks
  bare "Remote" as `unknown` — the agent must be confident). A WA location is
  NEVER inferred from an employer HQ or a regional label.
- **Employers** — WA hospitals, universities, state/local government, credit
  unions, aerospace and large regional employers (watchlist in
  `server/src/scrapers/targets.ts`); federal flows through USAJOBS.

### The two filters (intentionally two tiers)

| Filter | Tier | Behaviour |
| --- | --- | --- |
| `passesLocationFilter()` in `scrapers/types.ts` | harvest (permissive) | blocks out-of-area inserts; bare "Remote" passes without a non-US signal |
| `computeLocationEligibility()` in `scrapers/eligibility.ts` | agent (strict) | `eligible` = in-radius WA or explicit-US-remote; `ineligible` = confident out; `unknown` = bare Remote / bare WA → review-needed |

Both share the same WA geography lists, so they cannot drift apart.

---

## 🧱 Tech Stack

| Layer    | Choice                                                                                 |
| -------- | -------------------------------------------------------------------------------------- |
| DB       | PostgreSQL on **Neon** + **Drizzle ORM** (schema via `npm run db:push` — never hand-edit `db/migrations`) |
| Backend  | **Express** + TypeScript, routes in `server/src/api/`, queries in `server/src/db/queries/` |
| Frontend | **Vite** + React + TypeScript + **Tailwind** (functional components only)              |
| Deploy   | **Vercel** — static client at `/`, Express mounted at `/api`                            |
| Scans    | **GitHub Actions** (`.github/workflows/scan.yml`, daily 20:00 UTC) — Vercel Hobby caps serverless at ~60s |

---

## 🚀 Local development

```bash
# 1. Install
npm install

# 2. Configure env
cp .env.example .env
# Fill in DATABASE_URL + SCAN_SECRET (+ AGENT_API_KEY for the agent surface)

# 3. Push DB schema to Neon
npm run db:push

# 4. Dev (server :3001 + client :5173 with API proxy)
npm run dev
```

> This workspace has no local `.env` — scheduled scans and one-shot tank
> maintenance run on GitHub Actions with repo secrets (see "Tank maintenance").

---

## 📁 Layout

```
job-hunter-dashboard/
├── api/                   Vercel serverless entries
│   ├── index.ts              mounts Express at /api
│   └── cron.ts               ad-hoc scan trigger (scans run from Actions)
├── client/                React + Vite frontend — the two-panel dashboard
│   └── src/
│       ├── api/           typed fetch client
│       ├── components/    JobCard, StatsHeader, SettingsModal, badges
│       └── hooks/         usePanels, useStats, useSettings
├── server/                Express API + DB + scrapers
│   ├── src/
│   │   ├── agent/         MCP stdio adapter (search/get/ack)
│   │   ├── api/           routes only (per agents.md convention)
│   │   ├── db/
│   │   │   ├── queries/   all DB access lives here (per agents.md)
│   │   │   └── schema.ts  Drizzle schema (jobs + settings)
│   │   └── scrapers/
│   │       ├── types.ts   shared helpers + passesLocationFilter()
│   │       ├── eligibility.ts  WA geography + seniority bands + strict bucket
│   │       ├── targets.ts WA employer watchlist + add-a-company templates
│   │       └── playwright/  headless browser adapters (Amazon verified)
│   └── scripts/           one-shot ops scripts (reset-targeting,
│                          purge-legacy-tank, prune-locations, dump-openapi)
├── shared/                shared TS types (source-only; no compiled output)
├── openapi/agent.json     generated copy of the agent OpenAPI document
└── vercel.json            routes /api/* (no cron block — scans run on Actions)
```

---

## 🔁 Common commands

| Command                                    | Description                                                       |
| ------------------------------------------ | ----------------------------------------------------------------- |
| `npm run dev`                              | Start Express + Vite together                                     |
| `npm run typecheck`                        | Typecheck all three workspaces                                    |
| `npx tsc -p tsconfig.json --noEmit`        | Vercel-path typecheck (covers `api/` — the workspace one doesn't) |
| `npm run lint`                             | ESLint (CI runs the same)                                         |
| `npm test -w server`                       | Run the vitest suite                                              |
| `npm run build`                            | Emit `server/dist` + `client/dist`                                |
| `npm run scan`                             | One-off scan (needs `DATABASE_URL`)                               |
| `npm run prune:locations`                  | Delete DB rows that fail the current location filter              |
| `npm run db:push`                          | Apply schema changes to Neon                                      |
| `npm run db:studio`                        | Open Drizzle Studio UI                                            |
| `npm run mcp -w server`                    | Run the local MCP adapter over stdio                              |

---

## 🛰 Scheduled scan (GitHub Actions)

The scan runs **once daily at 20:00 UTC** via
[`.github/workflows/scan.yml`](.github/workflows/scan.yml), which runs
`npm run scan` directly on the Actions runner and writes to Neon. One scan a
day is deliberate — more is excessive for a single-producer tank.

> Ops note (2026-11-28): the workflow was auto-disabled by GitHub after ~60
> days of repo inactivity and was re-enabled via the API; if the dashboard
> goes quiet again, check Actions for `disabled_inactivity` first.

The in-app **"Refresh now"** button hits `/api/scan` (Express, same
`SCAN_SECRET` via `X-Scan-Secret`) for on-demand runs.

### Required repo secrets (Settings → Secrets and variables → Actions)

| Secret | Purpose | Status (verified 2026-11-28) |
| --- | --- | --- |
| `DATABASE_URL` | Neon connection string. **Required.** | ✅ alive |
| `ADZUNA_APP_ID` / `ADZUNA_API_KEY` | Adzuna aggregator. | ✅ working (use ≤1 geo query per scan to stay under rate limits) |
| `RAPIDAPI_KEY` | Active Jobs DB + JSearch (each needs its own Subscribe on the marketplace). | ⚠️ Active Jobs DB: monthly Jobs quota exhausted — resets on the plan's monthly anniversary (see Usage); JSearch: Subscribe on its marketplace page to activate |
| `USAJOBS_API_KEY` | USAJOBS federal aggregator. | ✅ key accepted (per-keyword queries) |

Scrapers whose key is missing or failing skip cleanly — only `DATABASE_URL`
is required for the workflow to run. The Muse is gone entirely: its public
jobs API was retired (Cloudflare-challenged, all endpoints 404), and
Hacker News "Who is hiring?" was dropped with the SWE target.

**On Indeed / LinkedIn / ZipRecruiter**: the app never scrapes those boards
directly (ToS violations, and Actions datacenter IPs get blocked instantly).
Coverage comes through sanctioned APIs instead — **JSearch** (Google for
Jobs upstream, which indexes postings from all three boards **including
staffing agencies** like Robert Half/TEKsystems/Insight Global, who are on
the watchlist) and **Active Jobs DB** (indexes LinkedIn/ATS-hosted roles).
Agency postings are leads on behalf of the real employer — the agent's
verification step resolves the true employer and posting.

---

## 🧰 Tank maintenance (one-shot ops)

[`.github/workflows/maintenance.yml`](.github/workflows/maintenance.yml)
(Actions → "Tank maintenance" → Run workflow) allowlists four tasks that need
repo secrets — this is scan/storage ops, **not** a deploy workflow:

| Task | What it does |
| --- | --- |
| `db-push` | Applies the Drizzle schema to Neon (`npm run db:push`) |
| `reset-targeting` | Overwrites the Neon settings store with the IT/WA keyword/location config |
| `purge-legacy-tank` | Deletes all legacy rows (used 2026-11-28 to drop the 2,430 SWE-era rows) |
| `prune-locations` | Deletes rows failing the current location filter |

Keywords/locations live in the **Neon settings store** (editable at runtime
via the dashboard's ⚙ Settings modal and `PUT /api/settings`) — the scan
reads them every run, so changing code alone doesn't retarget the harvest.

---

## 🔐 Env vars

See [`.env.example`](.env.example) for the full list. Minimum to boot:
`DATABASE_URL`, `SCAN_SECRET`, `AGENT_API_KEY` (only for `/api/agent`;
otherwise it 503s). **Never commit `.env`** and **never define
`VITE_AGENT_API_KEY`** — any `VITE_*` var is baked into the browser bundle.

---

## 🌐 HTTP API

Dashboard + ops surface (the `/api/agent` machine surface is documented in
the next section and in `openapi/agent.json`):

| Method   | Path                      | Auth                                         | Purpose                                                                     |
| -------- | ------------------------- | -------------------------------------------- | --------------------------------------------------------------------------- |
| `GET`    | `/api/health`             | —                                            | Liveness probe                                                              |
| `GET`    | `/api/panels`             | —                                            | The two dashboard panels: 4 best fits + 4 closing soon                      |
| `GET`    | `/api/jobs`               | —                                            | Filtered job list (`search`, `sources`, `workModes`, `postedWithinDays`, `companyScope`, `visibility`, `page`, `pageSize`) |
| `GET`    | `/api/jobs/stats`         | —                                            | Header counts (total, new-since-last-visit, hidden, by source, watchlist)   |
| `POST`   | `/api/jobs/acknowledge`   | —                                            | Mark everything seen — clears the "new" badge                               |
| `POST`   | `/api/jobs/:id/hide`      | —                                            | Hide one job from default views                                             |
| `DELETE` | `/api/jobs/:id/hide`      | —                                            | Unhide a hidden job                                                         |
| `POST`   | `/api/jobs/cleanup`       | `SCAN_SECRET`                                | Hard-delete expired + >180d-old rows (same rule as the weekly cron)         |
| `GET`    | `/api/settings`           | —                                            | Current keywords / locations / watchlist                                    |
| `PUT`    | `/api/settings`           | `AGENT_API_KEY` or `DASHBOARD_TOKEN` if set  | Replace settings (stays open in single-user deploys with neither configured) |
| `POST`   | `/api/scan`               | `SCAN_SECRET`                                | Trigger a full scan now (the ↻ Refresh now button)                          |

Secret-gated routes accept the secret via `X-Scan-Secret` (what the dashboard
buttons send, from `VITE_SCAN_SECRET`), `Authorization: Bearer`, or
`?secret=`. Not configured on the server → `503`; wrong secret → `401`.

---

## 🤖 Agent API v2

Key-gated surface at `/api/agent` for the external verification workflow:
the agent pulls candidates here, verifies each posting against its live
employer page, and keeps its own verified records. **This tank is a
candidate pool, not a source of truth — no write-backs except the ack stamp.**

### Authentication

```
Authorization: Bearer $AGENT_API_KEY     # or X-Agent-Key: $AGENT_API_KEY
```

Missing/wrong → `401`; not configured → `503` (fail-closed).

### Routes

| Method | Path                        | Purpose                                                          |
| ------ | --------------------------- | ---------------------------------------------------------------- |
| `GET`  | `/api/agent`                | Capability summary                                               |
| `GET`  | `/api/agent/openapi.json`   | OpenAPI 3.0 document (generated copy at `openapi/agent.json`)    |
| `GET`  | `/api/agent/jobs`           | Cursor-paginated search; remember `nextCursor`                   |
| `GET`  | `/api/agent/jobs/:id`       | Full record incl. `descriptionText`                              |
| `POST` | `/api/agent/jobs/:id/ack`   | Stamp `acknowledgedAt` = "reviewed by agent" (the only write)    |

### Typical pulls

```bash
# Fresh in-target entry-level leads since the last pull:
curl -H "Authorization: Bearer $AGENT_API_KEY" \
  "$BASE/api/agent/jobs?eligible=true&seniorities=entry,intern&newSince=2026-11-27T00:00:00Z&includeDescription=true"

# Postings closest to expiration (honest: only rows with a published close date sort as "closing"):
curl -H "Authorization: Bearer $AGENT_API_KEY" \
  "$BASE/api/agent/jobs?sort=closing_soon&limit=25"

# Mark a batch reviewed so the next newSince pull is clean:
curl -X POST -H "Authorization: Bearer $AGENT_API_KEY" "$BASE/api/agent/jobs/JOB_ID/ack"
```

### Contract (do not violate)

- Aggregator rows are LEADS only — verify against the employer/ATS page.
- No application submission, no application statuses, ever.
- No resume/profile/personal data in this repo, the DB, or API responses
  (the repo and its Vercel app are PUBLIC; fit scoring uses harvest
  criteria only).

### MCP adapter

`npm run mcp -w server` exposes `search_jobs`, `get_job`, and `ack_job` over
stdio (trusted local hosts only; remote agents use the REST API).

---

## 🧩 Notes & design decisions

- **No LinkedIn/Indeed direct scraping** — ToS violations. Active Jobs DB
  (Fantastic.Jobs via RapidAPI) is the sanctioned index for ATS-hosted roles.
- **`closesAt` honesty** — most ATS sources never publish a closing date;
  USAJOBS (`ApplicationCloseDate`) and Workday JSON-LD (`validThrough`) do.
  The "closing soon" panel only ever calls a row closing when `closesAt` is
  real; otherwise it says "longest posted".
- **Salary honesty** — only what's posted is shown; never fabricated.
- **Single-user** — no auth; a shared `SCAN_SECRET` protects write paths.
- **60-day auto-deactivation** — `runScan()` flips `active=false` on rows
  whose `postedAt` exceeds 60 days (reversible, not a delete).
- **Per-source fault isolation** — one malformed source payload reports an
  error for that source instead of killing the scan (the 2026-10/11
  numeric-`requisitionId` crash class).

For the full history of the original SWE build (2026-08), see the git log
and `HANDOFF.md`.
