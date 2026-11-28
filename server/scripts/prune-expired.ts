// Weekly tank cleanup: hard-delete expired + too-old job rows.
//
// Usage:  npm run prune:expired
// Scheduled Monday 00:00 PST via .github/workflows/cleanup.yml (this workspace
// has no local .env, so the scheduled run happens on the Actions runner where
// DATABASE_URL lives). The dashboard 🧹 Cleanup button hits the equivalent
// POST /api/jobs/cleanup route for on-demand runs.
//
// Rule (see server/src/db/queries/cleanup.ts): delete rows whose published
// closes_at has passed, plus rows older than MAX_JOB_AGE_DAYS (180d) anchored
// on posted_at falling back to first_seen_at. Prints before/after counts.

import '../src/config.js';
import { sql } from 'drizzle-orm';
import { db, schema } from '../src/db/client.js';
import { cleanupExpiredJobs, MAX_JOB_AGE_DAYS } from '../src/db/queries/cleanup.js';

async function countJobs(): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(schema.jobs);
  return Number(row?.count ?? 0);
}

async function main() {
  const before = await countJobs();
  console.log(`[cleanup] tank holds ${before} rows…`);

  const result = await cleanupExpiredJobs();
  console.log(
    `[cleanup] deleted ${result.deletedTotal} rows ` +
      `(${result.deletedExpired} expired, ${result.deletedOld} older than ${MAX_JOB_AGE_DAYS} days)`,
  );

  const after = await countJobs();
  console.log(`[cleanup] ${before} → ${after} rows`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[cleanup] fatal:', err);
    process.exit(1);
  });
