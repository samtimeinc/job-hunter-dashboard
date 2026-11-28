import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { Job, JobFilters, JobListResponse, JobSource, WorkMode } from '@jobhunt/shared';
import { db, schema } from '../client.js';
import { newId } from './helpers.js';

const DEFAULT_LIMIT = 100;
/** Guard against absurd values coming from the client. */
const MAX_LIMIT = 200;

/** One-shot fetch for the dashboard: filtered jobs plus the count of
 *  new-since-last-visit for the badge. (The application-tracker join and
 *  status filters were removed with the 2026-11 tracker strip.) */
export async function listJobs(filters: JobFilters = {}): Promise<JobListResponse> {
  const conditions = [eq(schema.jobs.active, true)];

  // Visibility filter: default 'active' excludes hidden jobs; 'hidden' shows only them.
  if (filters.visibility === 'hidden') {
    conditions.push(sql`${schema.jobs.hiddenAt} IS NOT NULL`);
  } else {
    conditions.push(sql`${schema.jobs.hiddenAt} IS NULL`);
  }

  if (filters.search) {
    const like = `%${filters.search}%`;
    conditions.push(
      or(sql`${schema.jobs.title} ILIKE ${like}`, sql`${schema.jobs.company} ILIKE ${like}`)!,
    );
  }
  if (filters.sources?.length) {
    conditions.push(inArray(schema.jobs.source, filters.sources as JobSource[]));
  }
  if (filters.workModes?.length) {
    conditions.push(inArray(schema.jobs.workMode, filters.workModes as WorkMode[]));
  }
  if (filters.companyScope === 'target') {
    conditions.push(eq(schema.jobs.isTargetCompany, true));
  } else if (filters.companyScope === 'other') {
    conditions.push(eq(schema.jobs.isTargetCompany, false));
  }
  if (filters.postedWithinDays) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - filters.postedWithinDays);
    // posted_at may be null for sources without it; treat null as "recent enough"
    conditions.push(or(isNull(schema.jobs.postedAt), gte(schema.jobs.postedAt, cutoff))!);
  }

  const where = and(...conditions);

  // Run the page query and the total-count query in parallel — both apply the
  // same filters, so the count reflects what would be returned across all pages.
  const requestedLimit = clamp(filters.pageSize ?? DEFAULT_LIMIT, 1, MAX_LIMIT);
  const page = Math.max(1, filters.page ?? 1);
  const offset = (page - 1) * requestedLimit;

  const [rows, [totalRow], [newCount]] = await Promise.all([
    db
      .select()
      .from(schema.jobs)
      .where(where)
      .orderBy(
        // Hidden view: most recently hidden first, so an accidental hide is
        // right at the top of the Hidden tab. Otherwise: unreviewed jobs
        // first (the "new" badge), then newest postings.
        ...(filters.visibility === 'hidden'
          ? [desc(schema.jobs.hiddenAt)]
          : [asc(schema.jobs.acknowledgedAt)]),
        desc(schema.jobs.postedAt),
        desc(schema.jobs.firstSeenAt),
      )
      .limit(requestedLimit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .where(where),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .where(
        and(
          eq(schema.jobs.active, true),
          isNull(schema.jobs.acknowledgedAt),
          sql`${schema.jobs.hiddenAt} IS NULL`,
        ),
      ),
  ]);

  const jobs = rows.map(serializeJob);

  return {
    jobs,
    total: Number(totalRow?.count ?? 0),
    newSinceLastVisit: Number(newCount?.count ?? 0),
    page,
    pageSize: requestedLimit,
  };
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Mark all currently-unreviewed jobs as seen. Clears the badge. */
export async function acknowledgeAll(): Promise<{ acknowledgedAt: string }> {
  const now = new Date();
  await db
    .update(schema.jobs)
    .set({ acknowledgedAt: now })
    .where(isNull(schema.jobs.acknowledgedAt));
  return { acknowledgedAt: now.toISOString() };
}

/** Stamp a single job as reviewed (used by the agent API's ack endpoint —
 *  the "reviewed by agent" signal that makes "new since last visit"
 *  meaningful for incremental agent syncs). */
export async function acknowledgeJob(jobId: string): Promise<{ acknowledgedAt: string }> {
  const now = new Date();
  await db.update(schema.jobs).set({ acknowledgedAt: now }).where(eq(schema.jobs.id, jobId));
  return { acknowledgedAt: now.toISOString() };
}

/** Hide a job — sets hiddenAt, removing it from default views. */
export async function hideJob(jobId: string): Promise<{ hiddenAt: string | null }> {
  const now = new Date();
  await db.update(schema.jobs).set({ hiddenAt: now }).where(eq(schema.jobs.id, jobId));
  return { hiddenAt: now.toISOString() };
}

/** Restore a hidden job — clears hiddenAt. */
export async function unhideJob(jobId: string): Promise<{ hiddenAt: string | null }> {
  await db.update(schema.jobs).set({ hiddenAt: null }).where(eq(schema.jobs.id, jobId));
  return { hiddenAt: null };
}

/**************************** INSERT PATH (used by scanners) ****************************/

export interface UpsertJobInput {
  externalId: string;
  source: JobSource;
  company: string;
  companySlug?: string | null;
  title: string;
  url: string;
  location?: string | null;
  workMode: WorkMode;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: 'year' | 'hour' | null;
  postedAt?: Date | null;
  /** Closing date when the source publishes one. Never fabricated. */
  closesAt?: Date | null;
  tags?: string[];
  isTargetCompany: boolean;
  descriptionText?: string | null;
  applyUrl?: string | null;
  companyDomain?: string | null;
  country?: string | null;
  requisitionId?: string | null;
  seniority?:
    | 'intern'
    | 'entry'
    | 'mid'
    | 'senior'
    | 'staff'
    | 'manager'
    | 'director'
    | null;
  duplicateGroupKey?: string | null;
  locationEligibility?: 'eligible' | 'ineligible' | 'unknown' | null;
}

/** How many jobs to write per DB round-trip. Neon HTTP round-trips are the
 *  dominant cost in a full scan, so we batch aggressively. */
const UPSERT_CHUNK_SIZE = 100;

/** Map a normalised input to the row shape used for insert / on-conflict. */
function toJobRow(input: UpsertJobInput) {
  return {
    id: newId(),
    externalId: input.externalId,
    source: input.source,
    company: input.company,
    companySlug: input.companySlug ?? null,
    title: input.title,
    url: input.url,
    location: input.location ?? null,
    workMode: input.workMode,
    salaryMin: input.salaryMin ?? null,
    salaryMax: input.salaryMax ?? null,
    salaryCurrency: input.salaryCurrency ?? null,
    salaryPeriod: input.salaryPeriod ?? null,
    // Guard against `Invalid Date` from any scraper (workday/usajobs/etc.
    // sometimes return unparseable date strings). Drizzle's timestamp coder
    // calls toISOString() unconditionally, which throws RangeError on an
    // Invalid Date and aborts the whole chunk. Coerce to null here.
    postedAt: input.postedAt && Number.isFinite(input.postedAt.getTime())
      ? input.postedAt
      : null,
    closesAt: input.closesAt && Number.isFinite(input.closesAt.getTime())
      ? input.closesAt
      : null,
    tags: input.tags ?? [],
    isTargetCompany: input.isTargetCompany,
    active: true,
    descriptionText: input.descriptionText ?? null,
    applyUrl: input.applyUrl ?? null,
    companyDomain: input.companyDomain ?? null,
    country: input.country ?? null,
    requisitionId: input.requisitionId ?? null,
    seniority: input.seniority ?? null,
    duplicateGroupKey: input.duplicateGroupKey ?? null,
    locationEligibility: input.locationEligibility ?? null,
  };
}

/** Idempotent batch insert used by scanners.
 *
 *  Collapses the old per-row SELECT + UPDATE/INSERT dance into ~3 round-trips
 *  per chunk (one existence probe, one INSERT for new rows, one
 *  INSERT .. ON CONFLICT DO UPDATE for existing rows). That matters on Vercel
 *  serverless: a full scan used to issue ~2 queries PER JOB (~800+ sequential
 *  HTTP round-trips to Neon), which blew past the function's maxDuration and
 *  504'd the /api/cron endpoint.
 *
 *  Semantics preserved from the single-row version:
 *   - On conflict (source + externalId): bump lastSeenAt, re-mark active,
 *     refresh source fields, keep acked status / hidden state untouched.
 *   - Returns the number of NEW rows inserted (used for scan stats).
 */
export async function upsertJobs(inputs: UpsertJobInput[]): Promise<{ inserted: number }> {
  let inserted = 0;

  for (let i = 0; i < inputs.length; i += UPSERT_CHUNK_SIZE) {
    const chunk = inputs.slice(i, i + UPSERT_CHUNK_SIZE);
    const source = chunk[0]!.source;
    const externalIds = chunk.map((c) => c.externalId);

    // One probe learns which rows already exist, so we can split the chunk
    // into pure-inserts and pure-updates without extra round-trips.
    const existing = await db
      .select({ externalId: schema.jobs.externalId })
      .from(schema.jobs)
      .where(and(eq(schema.jobs.source, source), inArray(schema.jobs.externalId, externalIds)));
    const existingIds = new Set(existing.map((r) => r.externalId));

    const newRows = chunk.filter((c) => !existingIds.has(c.externalId));
    const updateRows = chunk.filter((c) => existingIds.has(c.externalId));

    if (newRows.length) {
      await db.insert(schema.jobs).values(newRows.map(toJobRow));
      inserted += newRows.length;
    }
    if (updateRows.length) {
      await db
        .insert(schema.jobs)
        .values(updateRows.map(toJobRow))
        .onConflictDoUpdate({
          target: [schema.jobs.source, schema.jobs.externalId],
          set: {
            lastSeenAt: new Date(),
            active: true,
            title: sql`excluded.title`,
            url: sql`excluded.url`,
            location: sql`excluded.location`,
            workMode: sql`excluded.work_mode`,
            salaryMin: sql`excluded.salary_min`,
            salaryMax: sql`excluded.salary_max`,
            salaryCurrency: sql`excluded.salary_currency`,
            salaryPeriod: sql`excluded.salary_period`,
            postedAt: sql`excluded.posted_at`,
            closesAt: sql`excluded.closes_at`,
            tags: sql`excluded.tags`,
            // Refresh detail fields on every scan so corrections from the
            // source propagate. Sources that don't provide a field write
            // null, which keeps us honest about "we don't have it".
            descriptionText: sql`excluded.description_text`,
            applyUrl: sql`excluded.apply_url`,
            companyDomain: sql`excluded.company_domain`,
            country: sql`excluded.country`,
            requisitionId: sql`excluded.requisition_id`,
            seniority: sql`excluded.seniority`,
            duplicateGroupKey: sql`excluded.duplicate_group_key`,
            locationEligibility: sql`excluded.location_eligibility`,
          },
        });
    }
  }

  return { inserted };
}

/** Single-row convenience wrapper kept for callers that need one-at-a-time
 *  upserts. Returns true when the row was newly inserted. */
export async function upsertJob(input: UpsertJobInput): Promise<boolean> {
  const { inserted } = await upsertJobs([input]);
  return inserted === 1;
}

/**
 * Mark jobs whose `posted_at` is older than `maxAgeDays` as inactive. Called
 * once at the start of each scan so the dashboard doesn't accumulate stale
 * (likely-closed) postings forever.
 *
 * Simple, single-pass rule: anything posted > 60 days becomes `active=false`.
 * The dashboard's default view already filters `active=true`, so this keeps
 * the list fresh without deleting history (rows stay queryable via the
 * agent API's `active=false` filter).
 *
 * Idempotent — safe to run repeatedly. Returns the number of rows flipped.
 */
export async function deactivateStaleJobs(maxAgeDays = 60): Promise<number> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - maxAgeDays);
  const result = await db
    .update(schema.jobs)
    .set({ active: false })
    .where(
      and(
        eq(schema.jobs.active, true),
        // Only flip rows with a known postedAt older than the cutoff. Jobs
        // with null postedAt stay active (we have no basis to expire them).
        isNotNull(schema.jobs.postedAt),
        lt(schema.jobs.postedAt, cutoff),
      ),
    );
  return result.rowCount ?? 0;
}

/** Convert DB row (Date-typed timestamps) to JSON-safe shape that matches
 *  the shared Job type (ISO strings). */
function serializeJob(row: typeof schema.jobs.$inferSelect): Job {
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
    // Detail fields — nullable; remaining null until the source provides them.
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
