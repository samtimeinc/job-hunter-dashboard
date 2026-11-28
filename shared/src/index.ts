/**
 * Shared types between client and server.
 * Kept dependency-free so both bundles can import safely.
 */

export type JobSource =
  | 'remotive'
  | 'adzuna'
  | 'active-jobs-db'
  | 'jsearch'
  | 'usajobs'
  | 'greenhouse'
  | 'lever'
  | 'ashby'
  | 'playwright'
  | 'workday'
  | 'neogov'
  | 'icims'
  | 'uwhires';

export type WorkMode = 'remote' | 'hybrid' | 'onsite' | 'unknown';

/** Heuristic seniority band inferred from a job title. Mirrors the server
 *  `Seniority` type — kept in shared so the dashboard can type-tag filters
 *  without importing server internals. */
export type Seniority =
  | 'intern'
  | 'entry'
  | 'mid'
  | 'senior'
  | 'staff'
  | 'manager'
  | 'director';

/** Eligibility bucket an agent can route on. */
export type LocationEligibility = 'eligible' | 'ineligible' | 'unknown';

/** Canonical job record as stored in the DB and returned by the API.
 *  NOTE: this app is a candidate pool — it never records application
 *  statuses (the old application tracker was removed in the 2026-11
 *  repurpose; status tracking lives outside). */
export interface Job {
  id: string;
  externalId: string;
  source: JobSource;
  company: string;
  companySlug?: string | null;
  title: string;
  url: string;
  location: string | null;
  workMode: WorkMode;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod?: 'year' | 'hour' | null;
  postedAt: string | null;
  /** When the posting stops accepting applications. Only sources that
   *  publish closing dates populate this (USAJOBS `ApplicationCloseDate`
   *  today; NeoGov/UWHires when those adapters land). Null otherwise. */
  closesAt?: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  /** Tags/categories pulled from the source. */
  tags: string[];
  isTargetCompany: boolean;
  /** Null until "mark reviewed" is triggered — null = "new". Reused as the
   *  agent's "reviewed by agent" stamp so "new since last visit" stays
   *  meaningful for both consumers. */
  acknowledgedAt?: string | null;
  /** Timestamp when the user hid this job, or null if it's still visible. */
  hiddenAt?: string | null;
  /** Plain-text job description. Null when the source provides none. */
  descriptionText?: string | null;
  /** Direct application URL from the source, if distinct from `url`. */
  applyUrl?: string | null;
  /** Normalised company domain (e.g. "stripe.com"). Null when unknown. */
  companyDomain?: string | null;
  /** Normalised ISO-2 country code parsed from the location/structured
   *  source payload ("US"/"CA"/"IN"/…). Null when no confident signal. */
  country?: string | null;
  /** Source-provided stable requisition ID (Workday "JR11114", Greenhouse
   *  numeric job id, …). Null when not exposed by the source. */
  requisitionId?: string | null;
  /** Heuristic seniority band inferred from the title at insert time. Null
   *  when the title gave no usable signal. */
  seniority?: Seniority | null;
  /** Canonical duplicate-group key (stable hash of company+title+location+
   *  requisition id when present). Two rows that share this key are
   *  candidates for de-duplication display — they are NOT auto-collapsed. */
  duplicateGroupKey?: string | null;
  /** Stored location-eligibility bucket computed at insert time (and by the
   *  agent API for older rows). Lets filters/sorts run in SQL. */
  locationEligibility?: LocationEligibility | null;
  active?: boolean;
}

export interface JobListResponse {
  jobs: Job[];
  /** Total number of jobs matching the current filters (across all pages). */
  total: number;
  newSinceLastVisit: number;
  /** 1-based index of the page represented by `jobs` (1 if unpaginated). */
  page: number;
  /** Page size used for the request (number of jobs requested per page). */
  pageSize: number;
}

export type CompanyScope = 'all' | 'target' | 'other';

/** Which jobs to show based on their hidden flag. */
export type Visibility = 'active' | 'hidden';

export interface JobFilters {
  search?: string;
  sources?: JobSource[];
  workModes?: WorkMode[];
  companyScope?: CompanyScope;
  /** Controls whether hidden jobs are returned. Defaults to 'active'. */
  visibility?: Visibility;
  postedWithinDays?: number;
  /** 1-based page index. */
  page?: number;
  /** Number of jobs per page. */
  pageSize?: number;
}

export interface StatsResponse {
  total: number;
  newSinceLastVisit: number;
  bySource: Record<string, number>;
  targetCompanyCount: number;
  /** Active rows currently hidden from the default views — powers the
   *  count badge on the dashboard's Hidden tab. */
  hiddenCount: number;
}

export interface ScanResult {
  startedAt: string;
  finishedAt: string;
  source: string;
  fetched: number;
  inserted: number;
  errors: { source: string; message: string }[];
}

/** Mark jobs as acknowledged/reviewed so the "new" badge clears. */
export interface AcknowledgeResponse {
  acknowledgedAt: string;
}

/** Result of the stale-row cleanup (weekly cron + the dashboard 🧹 button):
 *  hard-deletes rows whose published closing date has passed and rows older
 *  than the max age (180 days, anchored on posted_at falling back to
 *  first_seen_at). */
export interface CleanupResponse {
  /** Rows deleted because closes_at is in the past. */
  deletedExpired: number;
  /** Rows deleted because they predate the 180-day cutoff. */
  deletedOld: number;
  /** deletedExpired + deletedOld. */
  deletedTotal: number;
  /** ISO instant the cleanup ran. */
  ranAt: string;
}

/** Empty body for hide/unhide endpoints — status conveyed via the HTTP code. */
export interface VisibilityUpdateResponse {
  hiddenAt: string | null;
}

/** Target-company + keyword config managed via /api/settings. */
export interface DashboardSettings {
  targetCompanies: string[];
  keywords: string[];
  locations: string[];
}

/** ── Dashboard panels (the whole human-facing surface) ────────────────── */

/** Why a row is in the "closing soon" panel. Honest labels: only rows with
 *  a known `closesAt` are ever "closing soon"; rows without one appear as
 *  "longest posted" (oldest still-active postings), never as expiring. */
export type PanelReason = 'closing_soon' | 'longest_posted';

export interface PanelJob extends Job {
  reason: PanelReason;
}

/** A "best fit" row — same job plus its mechanical fit score over the
 *  harvest criteria (role-family keyword match, seniority band, location
 *  eligibility bucket, data-quality flags). Purely structural; contains NO
 *  personal/resume data (this repo and its API are public). */
export interface FitJob extends Job {
  fitScore: number;
  /** Per-criterion score contribution so the number is explainable. */
  fitBreakdown: Record<string, number>;
}

export interface DashboardPanelsResponse {
  bestFits: FitJob[];
  closingSoon: PanelJob[];
  generatedAt: string;
}

/** ── Agent API ─────────────────────────────────────────────────────────── */

/** Agent-facing job. Same as {@link Job} but with `active` and the detail
 *  fields always present (description fields only when requested by the
 *  query — otherwise null to keep payloads small). */
export interface AgentJob extends Job {
  active: boolean;
  /** Per-record data-quality summary so an agent can rank the listing
   *  for actionability without inspecting every nullable field individually.
   *  Always present on agent responses (low-cost, high-signal). */
  dataQuality: AgentJobDataQuality;
  /** Canonical duplicate-group key for sibling records that may describe
   *  the same position. Two jobs with the same key are candidates for
   *  de-duplication display; they are NOT automatically collapsed. */
  duplicateGroupKey: string;
}

/** Data-quality summary attached to every agent job. Pure structural read of
 *  which key fields are populated + an eligibility bucket. The agent can use
 *  this to filter "only jobs with descriptions + apply URLs" etc. */
export interface AgentJobDataQuality {
  /** True when descriptionText is non-empty. */
  hasDescription: boolean;
  /** True when applyUrl OR url is non-empty (applyUrl preferred when set). */
  hasApplyUrl: boolean;
  /** True when postedAt is non-null. */
  hasPostedAt: boolean;
  /** True when closesAt is known (so "closest to expiration" is real). */
  hasClosesAt: boolean;
  /** Eligibility bucket (stored at insert; computed at query time for rows
   *  that predate the column). */
  locationEligibility: LocationEligibility;
  /** Resolved ISO-2 country code (debug aid for eligibility decisions). */
  country: string | null;
  /** True when this job shares a group key with at least one other row in the
   *  DB. Populated at query time by a single per-page `IN (group_key, …)`
   *  lookup. */
  possibleDuplicate: boolean;
}

/** Response shape for the cursor-paginated agent search endpoint. */
export interface AgentJobListResponse {
  jobs: AgentJob[];
  total: number;
  /** Opaque cursor to pass back as `cursor` for the next page, or null when
   *  the end of the result set has been reached. */
  nextCursor: string | null;
}

/** Filters accepted by the agent job search. */
export interface AgentJobFilters {
  search?: string;
  sources?: JobSource[];
  workModes?: WorkMode[];
  companyScope?: CompanyScope;
  visibility?: Visibility | 'all';
  postedWithinDays?: number;
  /** Only rows first seen at/after this ISO timestamp — "new since my last
   *  pull" for incremental agent syncs. */
  newSince?: string;
  /** When false, includes only jobs still seen in the last scan (default). */
  active?: boolean;
  limit?: number;
  /** Explicit page size override (alias for `limit`). */
  pageSize?: number;
  /** 1-based page index — only used when `cursor`/`page` is requested. */
  page?: number;
  /** Opaque cursor string returned from a previous response. Preferred over
   *  `page` for stable iteration. */
  cursor?: string;
  /** When true, include descriptionText on each job. */
  includeDescription?: boolean;
  /** When true, restrict results to the location-eligible bucket
   *  (in-radius WA on-site/hybrid, or explicit-US-remote). DOES NOT change
   *  what the dashboard inserts — this is the stricter agent-facing gate. */
  eligible?: boolean;
  /** When true, also include 'unknown'-eligibility rows (i.e. not
   *  confirmed-out-of-target). Combined with `eligible` this lets an agent
   *  request "eligible + review-needed" without ineligible noise. */
  includeUnknownEligibility?: boolean;
  /** Filter by ISO-2 country code(s) — e.g. `countries=US`. */
  countries?: string[];
  /** Career-stage filter: inferred seniority bands (entry, intern, mid). */
  seniorities?: Seniority[];
  /** Optional grouping fold: when true, collapse sibling jobs sharing a
   *  duplicateGroupKey to a single representative row per group (the newest).
   *  Default false — every row stays addressable. */
  collapseDuplicates?: boolean;
  /** Result ordering. Default 'newest_seen' (stable for cursor pagination);
   *  'closing_soon' = soonest closesAt first (nulls last); 'oldest_posted' =
   *  longest-posted first. */
  sort?: 'newest_seen' | 'closing_soon' | 'oldest_posted';
}
