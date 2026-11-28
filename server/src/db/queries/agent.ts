import { and, asc, desc, eq, gte, inArray, isNull, or, sql, lt } from 'drizzle-orm';
import type {
  AgentJob,
  AgentJobDataQuality,
  AgentJobFilters,
  AgentJobListResponse,
  CompanyScope,
  JobSource,
  Seniority,
  Visibility,
  WorkMode,
} from '@jobhunt/shared';
import { db, schema } from '../client.js';
import { computeLocationEligibility } from '../../scrapers/eligibility.js';
import { computeDuplicateGroupKey } from './dedupe.js';

const DEFAULT_LIMIT = 50;
/** Hard cap per request — agents can ask for up to 200, no more. */
const MAX_LIMIT = 200;

type AgentSort = NonNullable<AgentJobFilters['sort']>;

/**
 * Agent-facing job search — the candidate-pull surface for the external
 * verification workflow (the agent pulls from here and verifies each
 * posting against its live employer page; the tank is a candidate pool,
 * not a source of truth).
 *
 * Keyset (cursor) pagination applies to the default 'newest_seen' sort.
 * 'closing_soon' and 'oldest_posted' use LIMIT/OFFSET pages (page param)
 * and return nextCursor=null — those result sets are small and daily-sync
 * drift within a pull session is negligible.
 */
export async function listAgentJobs(filters: AgentJobFilters = {}): Promise<AgentJobListResponse> {
  const sort: AgentSort = filters.sort ?? 'newest_seen';

  // Conditions that apply BOTH to the page query and the total count.
  const conditions = [];

  // active filter — default true (still seen in the latest scan).
  const includeActive = filters.active ?? true;
  if (includeActive === true) {
    conditions.push(eq(schema.jobs.active, true));
  } else if (includeActive === false) {
    conditions.push(eq(schema.jobs.active, false));
  }

  // visibility — 'active' (default) excludes hidden; 'hidden' shows only
  // hidden rows; 'all' returns everything.
  const visibility = filters.visibility ?? 'active';
  if (visibility === 'hidden') {
    conditions.push(sql`${schema.jobs.hiddenAt} IS NOT NULL`);
  } else if (visibility === 'active') {
    conditions.push(sql`${schema.jobs.hiddenAt} IS NULL`);
  }

  if (filters.search) {
    const like = `%${filters.search}%`;
    const searchTerms = [
      sql`${schema.jobs.title} ILIKE ${like}`,
      sql`${schema.jobs.company} ILIKE ${like}`,
      // Also allow searching the description body when present, but only
      // when descriptions are requested (avoid double-costing when caller
      // asked for a light payload).
      ...(filters.includeDescription ? [sql`${schema.jobs.descriptionText} ILIKE ${like}`] : []),
    ];
    conditions.push(or(...searchTerms)!);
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
    conditions.push(or(isNull(schema.jobs.postedAt), gte(schema.jobs.postedAt, cutoff))!);
  }
  if (filters.newSince) {
    const since = new Date(filters.newSince);
    if (!Number.isNaN(since.getTime())) {
      conditions.push(gte(schema.jobs.firstSeenAt, since));
    }
    // Unparseable newSince → ignore the filter (fail-open) rather than 500.
  }
  if (filters.seniorities?.length) {
    conditions.push(inArray(schema.jobs.seniority, filters.seniorities as Seniority[]));
  }
  if (filters.countries?.length) {
    conditions.push(inArray(schema.jobs.country, filters.countries));
  }
  // Eligibility — the STORED bucket (computed at insert). Exact and cheap.
  //   • eligible=true ⇒ 'eligible' rows only (+ 'unknown' with includeUnknownEligibility)
  //   • eligible=false ⇒ 'ineligible' rows only
  if (filters.eligible === true) {
    conditions.push(
      filters.includeUnknownEligibility
        ? inArray(schema.jobs.locationEligibility, ['eligible', 'unknown'])
        : eq(schema.jobs.locationEligibility, 'eligible'),
    );
  } else if (filters.eligible === false) {
    conditions.push(eq(schema.jobs.locationEligibility, 'ineligible'));
  }

  const where = and(...conditions);

  const requestedLimit = clamp(filters.limit ?? filters.pageSize ?? DEFAULT_LIMIT, 1, MAX_LIMIT);

  // --- default sort: keyset cursor over (firstSeenAt DESC, id DESC) ---
  let pageRows: { job: typeof schema.jobs.$inferSelect }[] = [];
  let total = 0;
  let nextCursor: string | null = null;

  if (sort === 'newest_seen') {
    let cursorCondition: ReturnType<typeof or> | undefined;
    if (filters.cursor) {
      const cursorTuple = decodeCursor(filters.cursor);
      if (cursorTuple) {
        cursorCondition = or(
          lt(schema.jobs.firstSeenAt, cursorTuple.firstSeenAt),
          and(
            eq(schema.jobs.firstSeenAt, cursorTuple.firstSeenAt),
            lt(schema.jobs.id, cursorTuple.id),
          ),
        )!;
      }
      // Malformed cursor → ignore it (caller restarts from page 1).
    }
    const pageWhere = cursorCondition ? and(where, cursorCondition) : where;
    const fetchLimit = requestedLimit + 1;

    const [pageRowsX, [totalRow]] = await Promise.all([
      db
        .select()
        .from(schema.jobs)
        .where(pageWhere)
        .orderBy(desc(schema.jobs.firstSeenAt), desc(schema.jobs.id))
        .limit(fetchLimit),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.jobs)
        .where(where),
    ]);
    total = Number(totalRow?.count ?? 0);
    const hasNextPage = pageRowsX.length > requestedLimit;
    pageRows = pageRowsX.slice(0, requestedLimit).map((row) => ({ job: row }));
    if (hasNextPage && pageRows.length > 0) {
      const last = pageRows[pageRows.length - 1]!.job;
      nextCursor = encodeCursor(last.firstSeenAt, last.id);
    }
  } else {
    // closing_soon / oldest_posted — LIMIT/OFFSET pages.
    const page = Math.max(1, filters.page ?? 1);
    const offset = (page - 1) * requestedLimit;
    const orderBy =
      sort === 'closing_soon'
        ? [sql`${schema.jobs.closesAt} asc nulls last`, desc(schema.jobs.firstSeenAt)]
        : [sql`coalesce(${schema.jobs.postedAt}, ${schema.jobs.firstSeenAt}) asc`, asc(schema.jobs.id)];

    const [pageRowsX, [totalRow]] = await Promise.all([
      db
        .select()
        .from(schema.jobs)
        .where(where)
        .orderBy(...orderBy)
        .limit(requestedLimit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.jobs)
        .where(where),
    ]);
    total = Number(totalRow?.count ?? 0);
    pageRows = pageRowsX.map((row) => ({ job: row }));
  }

  // Compute the per-row duplicate-group keys for this page (used both to fold
  // siblings when collapseDuplicates=true AND to populate the
  // `dataQuality.possibleDuplicate` flag). We persist `duplicate_group_key`
  // at insert time so this lookup is a single cheap `WHERE IN (...) GROUP BY`
  // instead of an O(N) full-table scan per request.
  const groupKeys = new Map<string, string>(); // jobId → groupKey
  for (const r of pageRows) {
    groupKeys.set(
      r.job.id,
      r.job.duplicateGroupKey ??
        computeDuplicateGroupKey({
          company: r.job.company,
          title: r.job.title,
          location: r.job.location,
          country: r.job.country,
          requisitionId: r.job.requisitionId,
        }),
    );
  }

  // One grouped count lookup across the whole jobs table — restricted to the
  // group keys present on this page. Returns only keys that occur more than
  // once in the global sibling set (so `possibleDuplicate` reflects ALL known
  // rows, not just the visible page).
  const groupOccurrences = new Map<string, number>();
  if (groupKeys.size > 0) {
    const keyList = Array.from(new Set(groupKeys.values()));
    const rows = await db
      .select({ key: schema.jobs.duplicateGroupKey, count: sql<number>`count(*)::int` })
      .from(schema.jobs)
      .where(inArray(schema.jobs.duplicateGroupKey, keyList))
      .groupBy(schema.jobs.duplicateGroupKey);
    for (const r of rows) {
      if (r.key && r.count > 1) groupOccurrences.set(r.key, r.count);
    }
  }

  const collapsed =
    filters.collapseDuplicates && pageRows.length > 0 ? collapseRows(pageRows, groupKeys) : pageRows;

  const jobs = collapsed.map((r) => {
    const groupKey = groupKeys.get(r.job.id) ?? '';
    const possibleDuplicate = (groupOccurrences.get(groupKey) ?? 0) > 1;
    return serializeAgentJob(r.job, filters.includeDescription, {
      duplicateGroupKey: groupKey,
      possibleDuplicate,
    });
  });

  return { jobs, total, nextCursor };
}

/** Collapse rows sharing a duplicate-group key to a single representative
 *  (the most recently seen per group). Preserves the row order from the page
 *  query so the existing ordering stays stable in the response. */
function collapseRows(
  rows: { job: typeof schema.jobs.$inferSelect }[],
  groupKeys: Map<string, string>,
): { job: typeof schema.jobs.$inferSelect }[] {
  const seen = new Set<string>();
  const out: typeof rows = [];
  for (const r of rows) {
    const key = groupKeys.get(r.job.id) ?? r.job.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Encode (firstSeenAt, id) into an opaque base64 cursor. The contents are not
 *  secret — they're just a pagination bookmark — but wrapping them keeps the
 *  API contract plausibly stable if we later change the ordering key. */
export function encodeCursor(firstSeenAt: Date, id: string): string {
  const payload = JSON.stringify({
    t: firstSeenAt.toISOString(),
    i: id,
    v: 2,
  });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

/** Decode a cursor produced by {@link encodeCursor}. Returns null on a
 *  malformed/expired value so the caller can simply start over from page 1. */
export function decodeCursor(cursor: string): { firstSeenAt: Date; id: string } | null {
  try {
    const payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      t?: string;
      i?: string;
      v?: number;
    };
    if (!payload?.t || !payload?.i) return null;
    const d = new Date(payload.t);
    if (Number.isNaN(d.getTime())) return null;
    return { firstSeenAt: d, id: payload.i };
  } catch {
    return null;
  }
}

/** Fetch a single job by id with detail fields. Returns null when the row
 *  doesn't exist (so the route can emit a 404). */
export async function getAgentJob(
  jobId: string,
  opts: { includeDescription?: boolean } = {},
): Promise<AgentJob | null> {
  const [row] = await db
    .select()
    .from(schema.jobs)
    .where(eq(schema.jobs.id, jobId))
    .limit(1);
  if (!row) return null;
  return serializeAgentJob(row, opts.includeDescription ?? true, {
    duplicateGroupKey: row.duplicateGroupKey ?? '',
    possibleDuplicate: false, // getAgentJob doesn't run the group-occurrence lookup
  });
}

/** Per-job extra metadata computed at query time. Used by serializeAgentJob
 *  so the single-item and list endpoints share the same code path. */
interface AgentJobExtras {
  duplicateGroupKey: string;
  possibleDuplicate: boolean;
}

/** Serialise a DB row to the AgentJob shape. Description fields are stripped
 *  unless `includeDescription` is true (callers who don't need the body keep
 *  their payloads small). All other detail fields (applyUrl, companyDomain)
 *  are always included because they're cheap and useful for routing. */
function serializeAgentJob(
  row: typeof schema.jobs.$inferSelect,
  includeDescription?: boolean,
  extras?: AgentJobExtras,
): AgentJob {
  const duplicateGroupKey = extras?.duplicateGroupKey ?? row.duplicateGroupKey ?? '';
  const possibleDuplicate = extras?.possibleDuplicate ?? false;
  const country = row.country ?? null;
  // Prefer the stored bucket; fall back to computing for any row that
  // predates the column.
  const locationEligibility = row.locationEligibility ?? computeLocationEligibility(
    country,
    row.location,
    row.workMode,
  );
  const dataQuality: AgentJobDataQuality = {
    hasDescription: Boolean(row.descriptionText && row.descriptionText.trim().length > 0),
    hasApplyUrl: Boolean(
      (row.applyUrl ?? '').trim().length > 0 || (row.url ?? '').trim().length > 0,
    ),
    hasPostedAt: row.postedAt != null,
    hasClosesAt: row.closesAt != null,
    locationEligibility,
    country,
    possibleDuplicate,
  };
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
    active: row.active,
    // Detail fields.
    descriptionText: includeDescription ? (row.descriptionText ?? null) : null,
    applyUrl: row.applyUrl ?? null,
    companyDomain: row.companyDomain ?? null,
    country,
    requisitionId: row.requisitionId ?? null,
    seniority: row.seniority ?? null,
    duplicateGroupKey,
    locationEligibility,
    dataQuality,
  };
}

/** Helper for route handlers — parse the agent filter query string.
 *  Kept here so it shares the source/workMode string sets with the
 *  query layer rather than being duplicated at the route. */
export function parseAgentFilters(query: Record<string, unknown>): AgentJobFilters {
  return {
    search: typeof query.search === 'string' ? query.search : undefined,
    sources: parseList(query.sources) as JobSource[] | undefined,
    workModes: parseList(query.workModes) as WorkMode[] | undefined,
    companyScope: parseCompanyScope(query.companyScope),
    visibility: parseAgentVisibility(query.visibility),
    postedWithinDays: parseNumber(query.postedWithinDays),
    newSince: parseIsoDate(query.newSince),
    active: parseBool(query.active),
    limit: parseNumber(query.limit),
    pageSize: parseNumber(query.pageSize),
    page: parseNumber(query.page),
    cursor: typeof query.cursor === 'string' ? query.cursor : undefined,
    includeDescription: parseBool(query.includeDescription) ?? false,
    eligible: parseBool(query.eligible),
    includeUnknownEligibility: parseBool(query.includeUnknownEligibility),
    countries: parseList(query.countries)?.map((c) => c.toUpperCase()),
    seniorities: parseSeniorities(query.seniorities),
    collapseDuplicates: parseBool(query.collapseDuplicates),
    sort: parseSort(query.sort),
  };
}

function parseList(value: unknown): string[] | undefined {
  if (!value) return undefined;
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string')
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  return undefined;
}

const SENIORITY_VALUES: ReadonlySet<string> = new Set([
  'intern',
  'entry',
  'mid',
  'senior',
  'staff',
  'manager',
  'director',
]);
function parseSeniorities(value: unknown): Seniority[] | undefined {
  const list = parseList(value);
  if (!list?.length) return undefined;
  const filtered = list.filter((s): s is Seniority => SENIORITY_VALUES.has(s));
  return filtered.length ? filtered : undefined;
}

/** Only accept parseable ISO datetimes; garbage → undefined (fail-open). */
function parseIsoDate(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function parseSort(value: unknown): AgentJobFilters['sort'] {
  if (value === 'newest_seen' || value === 'closing_soon' || value === 'oldest_posted') {
    return value;
  }
  return undefined;
}

function parseNumber(value: unknown): number | undefined {
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

function parseBool(value: unknown): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.toLowerCase();
    if (v === 'true' || v === '1') return true;
    if (v === 'false' || v === '0') return false;
  }
  return undefined;
}

function parseCompanyScope(value: unknown): CompanyScope | undefined {
  if (value === 'all' || value === 'target' || value === 'other') return value;
  return undefined;
}

function parseAgentVisibility(value: unknown): Visibility | 'all' | undefined {
  if (value === 'active' || value === 'hidden' || value === 'all') return value;
  return undefined;
}
