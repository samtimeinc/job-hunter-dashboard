import { and, isNotNull, lt, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { CleanupResponse } from '@jobhunt/shared';
import { db, schema } from '../client.js';

/** Rows older than this are deleted outright. The daily scan's
 *  deactivateStaleJobs(60) already flips >60d rows to active=false (hidden
 *  from the default view); this hard delete is the second stage so the tank
 *  never grows unbounded. */
export const MAX_JOB_AGE_DAYS = 180;

/** Pass-1 predicate — expired rows: a published closes_at in the past.
 *  Exported so the unit test can assert the SQL semantics via PgDialect
 *  rendering (single source of truth — the delete uses this directly). */
export function expiredRowsPredicate(now: Date): SQL {
  return and(isNotNull(schema.jobs.closesAt), lt(schema.jobs.closesAt, now))!;
}

/** Pass-2 predicate — rows older than `cutoff`: posting age anchored on
 *  posted_at when the source publishes one, first_seen_at otherwise.
 *  Exported for the same testability reason. */
export function tooOldRowsPredicate(cutoff: Date): SQL {
  return lt(sql`coalesce(${schema.jobs.postedAt}, ${schema.jobs.firstSeenAt})`, cutoff);
}

/** Hard-delete expired + too-old job rows.
 *
 *  Two passes, so the response can report each bucket honestly:
 *   1. Expired — a published closes_at in the past means the opening stopped
 *      accepting applications, no matter what the source's listing page still
 *      shows. Rows without a closes_at are never fabricated one, so they can
 *      only fall out via pass 2.
 *   2. Too old — the posting predates the age cutoff, anchored on posted_at
 *      when the source publishes one and first_seen_at otherwise (COALESCE,
 *      mirroring the "never fabricated" rule: we use the oldest date we
 *      actually have).
 *
 *  Rows are removed regardless of their active flag — inactive rows are kept
 *  queryable only up to the same 180d horizon (single-user tank with
 *  disposable rows, per the 2026-11 retarget vision).
 *
 *  Idempotent — safe to run repeatedly (weekly cron + on-demand button).
 */
export async function cleanupExpiredJobs(now: Date = new Date()): Promise<CleanupResponse> {
  // Exact 180×24h duration back from `now` — not local-calendar math
  // (setDate), which drifts an hour when the window crosses a DST boundary.
  const cutoff = new Date(now.getTime() - MAX_JOB_AGE_DAYS * 24 * 60 * 60 * 1000);

  // Pass 1 — real closing date has passed.
  const expired = await db.delete(schema.jobs).where(expiredRowsPredicate(now));

  // Pass 2 — posting age (posted_at, falling back to first_seen_at) exceeds
  // the cutoff. Rows deleted in pass 1 are already gone, so they are not
  // double-counted here.
  const old = await db.delete(schema.jobs).where(tooOldRowsPredicate(cutoff));

  const deletedExpired = expired.rowCount ?? 0;
  const deletedOld = old.rowCount ?? 0;
  return {
    deletedExpired,
    deletedOld,
    deletedTotal: deletedExpired + deletedOld,
    ranAt: now.toISOString(),
  };
}
