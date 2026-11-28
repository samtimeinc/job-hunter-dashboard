import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// .env lives at the monorepo root — load it from there regardless of cwd.
// config.ts is at server/src/, so the root is two levels up.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Centralised config. Reads everything from env with safe fallbacks.
 * Throws on missing required vars at boot so failures are loud and early.
 */
function required(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (!value) {
    throw new Error(`Missing required env var: ${key}`);
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 3001),
  /** Neon (or any Postgres) connection string. */
  databaseUrl: required('DATABASE_URL', 'postgresql://postgres:postgres@localhost:5432/jobhunt'),
  /** Shared secret protecting scan/stats write endpoints (cron + manual). */
  scanSecret: process.env.SCAN_SECRET ?? '',
  /** Optional user-gate key for the dashboard itself (single-user). */
  dashboardToken: process.env.DASHBOARD_TOKEN ?? '',
  /** Secret authorising machine-to-machine access to /api/agent.
   *  Server-only — MUST NOT be surfaced as a VITE_* var (would ship to the
   *  browser bundle). Accept the key via Authorization: Bearer or X-Agent-Key. */
  agentApiKey: process.env.AGENT_API_KEY ?? '',
  clientOrigin: process.env.CLIENT_ORIGIN ?? 'http://localhost:5173',
  isVercel: Boolean(process.env.VERCEL),
  keys: {
    adzunaAppId: process.env.ADZUNA_APP_ID ?? '',
    adzunaApiKey: process.env.ADZUNA_API_KEY ?? '',
    /** Active Jobs DB by Fantastic.Jobs via RapidAPI — hourly-refreshed
     *  jobs database drawn from 200k+ career sites / 25+ ATS platforms.
     *  Docs: https://rapidapi.com/fantastic-jobs-fantastic-jobs-default/api/active-jobs-db
     *  Endpoint: GET https://active-jobs-db.p.rapidapi.com/active-ats
     *  NOTE: same RapidAPI key works for every RapidAPI provider — you just
     *  click "Subscribe" on each API's marketplace page. */
    activeJobsDbRapidApiKey: process.env.RAPIDAPI_KEY ?? '',
    /** JSearch (OpenWeb Ninja) via RapidAPI — Google-for-Jobs upstream.
     *  Sanctioned coverage of Indeed/LinkedIn/ZipRecruiter-indexed postings
     *  incl. staffing agencies. Same RAPIDAPI_KEY; REQUIRES its own free
     *  Subscribe on the marketplace page or the API returns 403.
     *  Docs: https://rapidapi.com/openweb-ninja-openweb-ninja-default/api/jsearch */
    jsearchRapidApiKey: process.env.RAPIDAPI_KEY ?? '',
    /** USAJOBS official federal job search — free tier, email signup at
     *  developer.usajobs.gov. Docs: https://developer.usajobs.gov/API-Reference */
    usajobsApiKey: process.env.USAJOBS_API_KEY ?? '',
  },
} as const;
