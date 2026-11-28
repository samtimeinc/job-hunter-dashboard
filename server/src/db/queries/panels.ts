import { and, asc, desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';
import type { DashboardPanelsResponse, FitJob, PanelJob } from '@jobhunt/shared';
import { db, schema } from '../client.js';
import { getDashboardSettings } from './settings.js';

/** Panel size — the dashboard's tabbed view shows 16 cards per panel in a
 *  4×4 grid (2026-11: grew from the original 4-card two-column layout). */
const PANEL_SIZE = 16;
/** Candidate pool fetched for fit scoring. The tank is small (a few hundred
 *  live rows); a bounded recent slice keeps scoring O(1) in practice. */
const FIT_CANDIDATE_POOL = 300;

/**
 * The whole human-facing surface of the dashboard: two panels.
 *
 *  1. Best fits — a MECHANICAL score over the harvest criteria:
 *     role-family keyword match (from the settings store), seniority band,
 *     location-eligibility bucket, and data-quality flags. No personal or
 *     resume data exists anywhere in this computation — it scores the
 *     posting, never a person. Every contribution is returned in
 *     `fitBreakdown` so the number is explainable.
 *
 *  2. Closing soon — rows with a known `closesAt` ordered soonest-first.
 *     Labelled honestly: when fewer than PANEL_SIZE rows have a closing
 *     date (most ATS sources never publish one), the remainder are the
 *     longest-posted still-active rows, explicitly labelled
 *     'longest_posted' — an old Greenhouse req is NEVER presented as
 *     "expires tomorrow".
 */
export async function getDashboardPanels(): Promise<DashboardPanelsResponse> {
  const visible = and(eq(schema.jobs.active, true), isNull(schema.jobs.hiddenAt));

  const [candidates, closingRows, keywords] = await Promise.all([
    db
      .select()
      .from(schema.jobs)
      .where(visible)
      .orderBy(desc(schema.jobs.firstSeenAt))
      .limit(FIT_CANDIDATE_POOL),
    db
      .select()
      .from(schema.jobs)
      .where(and(visible, isNotNull(schema.jobs.closesAt), gte(schema.jobs.closesAt, new Date())))
      .orderBy(asc(schema.jobs.closesAt))
      .limit(PANEL_SIZE),
    getDashboardSettings(),
  ]);

  const keywordsLower = keywords.keywords.map((k) => k.toLowerCase()).filter(Boolean);

  const bestFits: FitJob[] = candidates
    .map((row) => {
      const { score, breakdown } = scoreFit(row, keywordsLower);
      return { ...serializeJobShape(row), fitScore: score, fitBreakdown: breakdown };
    })
    .sort((a, b) => b.fitScore - a.fitScore || b.firstSeenAt.localeCompare(a.firstSeenAt))
    .slice(0, PANEL_SIZE);

  const closingSoon: PanelJob[] = closingRows.map((row) => ({
    ...serializeJobShape(row),
    reason: 'closing_soon' as const,
  }));

  // Backfill with longest-posted rows (honest fallback, never "expiring").
  if (closingSoon.length < PANEL_SIZE) {
    const usedIds = new Set(closingSoon.map((j) => j.id));
    const longest = await db
      .select()
      .from(schema.jobs)
      .where(visible)
      .orderBy(
        // postedAt is the honest age signal; rows without one fall back to
        // firstSeenAt (both ascending = oldest first).
        sql`coalesce(${schema.jobs.postedAt}, ${schema.jobs.firstSeenAt}) asc`,
      )
      .limit(PANEL_SIZE * 3); // headroom to skip rows already in the panel
    for (const row of longest) {
      if (closingSoon.length >= PANEL_SIZE) break;
      if (usedIds.has(row.id)) continue;
      usedIds.add(row.id);
      closingSoon.push({ ...serializeJobShape(row), reason: 'longest_posted' as const });
    }
  }

  return {
    bestFits,
    closingSoon,
    generatedAt: new Date().toISOString(),
  };
}

function serializeJobShape(
  row: typeof schema.jobs.$inferSelect,
): Omit<PanelJob, 'reason'> & { reason?: PanelJob['reason'] } {
  return {
    id: row.id,
    externalId: row.externalId,
    source: row.source,
    company: row.company,
    companySlug: row.companySlug ?? null,
    title: row.title,
    url: row.url,
    location: row.location ?? null,
    workMode: row.workMode,
    salaryMin: row.salaryMin ?? null,
    salaryMax: row.salaryMax ?? null,
    salaryCurrency: row.salaryCurrency ?? null,
    salaryPeriod: row.salaryPeriod ?? null,
    postedAt: row.postedAt ? row.postedAt.toISOString() : null,
    closesAt: row.closesAt ? row.closesAt.toISOString() : null,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    tags: row.tags ?? [],
    isTargetCompany: row.isTargetCompany,
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
    hiddenAt: row.hiddenAt ? row.hiddenAt.toISOString() : null,
    descriptionText: row.descriptionText ?? null,
    applyUrl: row.applyUrl ?? null,
    companyDomain: row.companyDomain ?? null,
    country: row.country ?? null,
    requisitionId: row.requisitionId ?? null,
    seniority: row.seniority ?? null,
    duplicateGroupKey: row.duplicateGroupKey ?? null,
    locationEligibility: row.locationEligibility ?? null,
    active: row.active,
  };
}

/** Mechanical fit score. Weights are simple integers-by-2 so the breakdown
 *  reads cleanly; nothing here is tuned per-person (there is no person data
 *  in this repo, DB, or API — by design, see the integration contract). */
function scoreFit(
  row: typeof schema.jobs.$inferSelect,
  keywordsLower: string[],
): { score: number; breakdown: Record<string, number> } {
  const breakdown: Record<string, number> = {};

  // Role-family keyword match against the harvest criteria.
  const titleLower = row.title.toLowerCase();
  const tagText = (row.tags ?? []).join(' ').toLowerCase();
  const titleHits = keywordsLower.filter((k) => titleLower.includes(k));
  const tagHits = keywordsLower.filter((k) => k !== '' && tagText.includes(k)).filter(
    (k) => !titleHits.includes(k),
  );
  breakdown.titleKeywords = Math.min(titleHits.length * 2, 6);
  breakdown.tagKeywords = Math.min(tagHits.length, 2);

  // Seniority band — entry is the target; intern just behind; mid still
  // useful; excluded bands never persist (orchestrator gate).
  breakdown.seniority =
    row.seniority === 'entry'
      ? 4
      : row.seniority === 'intern'
        ? 3
        : row.seniority === 'mid'
          ? 2
          : 1; // null = unknown, mild keep

  // Location eligibility bucket (stored at insert).
  breakdown.location =
    row.locationEligibility === 'eligible' ? 4 : row.locationEligibility === 'unknown' ? 1 : 0;

  // Data-quality flags — actionability for the agent-driven verification
  // workflow downstream (employer/ATS URL is canonical, agent verifies live).
  breakdown.applyUrl = (row.applyUrl ?? row.url ?? '').trim() ? 2 : 0;
  breakdown.description = row.descriptionText?.trim() ? 1 : 0;
  breakdown.postedAt = row.postedAt != null ? 1 : 0;
  breakdown.closesAt = row.closesAt != null ? 1 : 0;

  breakdown.targetCompany = row.isTargetCompany ? 2 : 0;

  const score = Object.values(breakdown).reduce((sum, v) => sum + v, 0);
  return { score, breakdown };
}
