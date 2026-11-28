// ONE-SHOT (2026-11 retarget): purge every legacy row from the tank.
//
// The entire existing harvest was collected under the old software-engineer
// targeting (React/Node/TypeScript, Seattle-or-Remote, 32 SWE companies).
// After the retarget those rows would pollute the two dashboard panels for
// weeks until the 60-day auto-deactivation — so we delete them all and let
// the next retargeted scan refill the tank.
//
// This intentionally deletes EVERYTHING (including in-radius rows and the
// dropped hackernews/themuse sources) — no harvested row predates the
// retarget, so there is nothing legitimate to keep. application_trackers
// rows cascade automatically (FK onDelete: cascade); status tracking lives
// outside this app now.
//
// Run (from a context with DATABASE_URL):
//   npx tsx server/scripts/purge-legacy-tank.ts
// or via the Actions "Tank maintenance" workflow → purge-legacy-tank.
//
// Idempotent — a second run deletes nothing.

import { sql } from 'drizzle-orm';
import '../src/config.js';
import { db, schema } from '../src/db/client.js';

async function main() {
  const bySource = await db
    .select({ source: schema.jobs.source, count: sql<number>`count(*)::int` })
    .from(schema.jobs)
    .groupBy(schema.jobs.source);

  const total = bySource.reduce((sum, r) => sum + Number(r.count), 0);
  console.log('[purge] legacy tank contents:');
  for (const r of bySource) console.log(`  ${r.source}: ${r.count}`);
  console.log(`[purge] deleting ${total} legacy job(s)…`);

  if (total > 0) {
    await db.delete(schema.jobs);
  }
  console.log('[purge] done — tank is empty; the next scan refills it with the IT/WA target');
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[purge] fatal:', err);
    process.exit(1);
  });
