import { and, count, eq, isNotNull, isNull } from 'drizzle-orm';
import type { StatsResponse } from '@jobhunt/shared';
import { db, schema } from '../client.js';

/** Aggregate counts powering the dashboard header.
 *  Hidden jobs are excluded from every count except `hiddenCount` — they're
 *  effectively off-dashboard, but the Hidden tab's badge needs their number
 *  (matching what `?visibility=hidden` returns: active + hidden). */
export async function getStats(): Promise<StatsResponse> {
  const visible = and(eq(schema.jobs.active, true), isNull(schema.jobs.hiddenAt));
  const hidden = and(eq(schema.jobs.active, true), isNotNull(schema.jobs.hiddenAt));

  const [totalRow] = await db.select({ total: count() }).from(schema.jobs).where(visible);

  const [newRow] = await db
    .select({ count: count() })
    .from(schema.jobs)
    .where(and(visible, isNull(schema.jobs.acknowledgedAt)));

  const [targetRow] = await db
    .select({ count: count() })
    .from(schema.jobs)
    .where(and(visible, eq(schema.jobs.isTargetCompany, true)));

  const [hiddenRow] = await db.select({ count: count() }).from(schema.jobs).where(hidden);

  const sourceRows = await db
    .select({
      source: schema.jobs.source,
      count: count(),
    })
    .from(schema.jobs)
    .where(visible)
    .groupBy(schema.jobs.source);

  return {
    total: Number(totalRow?.total ?? 0),
    newSinceLastVisit: Number(newRow?.count ?? 0),
    targetCompanyCount: Number(targetRow?.count ?? 0),
    hiddenCount: Number(hiddenRow?.count ?? 0),
    bySource: Object.fromEntries(sourceRows.map((r) => [r.source, Number(r.count)])),
  };
}
