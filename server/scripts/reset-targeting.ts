import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../src/config.js'; // ensures env is read
import { getDashboardSettings, setDashboardSettings } from '../src/db/queries/settings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

/**
 * ONE-SHOT (2026-11 retarget): overwrite the runtime settings store in Neon
 * with the new target config.
 *
 * Why this exists as a script: keywords/locations live in the DB, not in
 * code — the scan reads them on every run. Replacing code alone is NOT
 * enough; the stored SWE-era values ("JavaScript frontend…", "Seattle,
 * Remote, Bellevue, … Bellingham") would keep filtering the harvest long
 * after the code changed.
 *
 * Idempotent — safe to re-run; it simply rewrites the same values.
 *
 * Run (from a context with DATABASE_URL — no local .env in this workspace):
 *   npx tsx server/scripts/reset-targeting.ts
 * or via the Actions "Tank maintenance" workflow → reset-targeting.
 */

/** Mirrors DEFAULT_KEYWORDS in server/src/scrapers/orchestrator.ts. The two
 *  QA/SDET families (added 2026-12) sit FIRST so they land inside JSearch's
 *  6-keyword window (jsearch.ts buildQuery slices the head of the list — it
 *  is a single request per scan). */
const KEYWORDS = [
  'QA automation',
  'SDET',
  'help desk',
  'service desk',
  'IT support',
  'technical support',
  'desktop support',
  'support technician',
  'network technician',
  'network administrator',
  'system administrator',
  'systems administrator',
  'NOC technician',
  'IT operations',
  'IT technician',
  'cybersecurity analyst',
  'security analyst',
];

/** Mirrors DEFAULT_LOCATIONS in orchestrator.ts. "Washington" enables the
 *  Tukwila-radius on-site rule; "Remote" the explicit-US-remote rule. */
const LOCATIONS = ['Washington', 'Remote'];

async function main(): Promise<void> {
  const before = await getDashboardSettings();
  console.log('[reset-targeting] before:', JSON.stringify(before));
  await setDashboardSettings({
    targetCompanies: [], // watchlist lives in server/src/scrapers/targets.ts now
    keywords: KEYWORDS,
    locations: LOCATIONS,
  });
  const after = await getDashboardSettings();
  console.log('[reset-targeting] after:', JSON.stringify(after));
}

main().catch((err) => {
  console.error('[reset-targeting] fatal:', err);
  process.exit(1);
});
