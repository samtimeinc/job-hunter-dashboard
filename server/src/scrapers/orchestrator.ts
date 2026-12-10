import type { ScanResult } from '@jobhunt/shared';
import { deactivateStaleJobs, upsertJobs } from '../db/queries/jobs.js';
import { getDashboardSettings } from '../db/queries/settings.js';
import { isTargetCompany, TARGET_COMPANIES, type TargetCompany } from './targets.js';
import { scrapeAdzuna } from './adzuna.js';
import { scrapeAshby } from './ashby.js';
import { scrapeGreenhouse } from './greenhouse.js';
import { scrapeActiveJobsDb } from './active-jobs-db.js';
import { scrapeJSearch } from './jsearch.js';
import { scrapeLever } from './lever.js';
import { scrapeRemotive } from './remotive.js';
import { scrapeUsaJobs } from './usajobs.js';
import { scrapeWorkday } from './workday.js';
import { scrapePlaywright } from './playwright/index.js';
import { closeBrowser } from './playwright/browser.js';
import {
  EXCLUDED_SENIORITY,
  passesLocationFilter,
  type RawJob,
  type ScraperResult,
} from './types.js';
import {
  computeLocationEligibility,
  detectCountry,
  detectSeniority,
} from './eligibility.js';
import { computeDuplicateGroupKey } from '../db/queries/dedupe.js';

/** Fallback harvest keywords when the settings store is empty — the
 *  early-career IT-support role families (2026-11 retarget) plus the QA
 *  families (2026-12: QA automation / SDET). The live values come from the
 *  settings store in Neon, edited via /api/settings — keep the two lists in
 *  sync when adding a role family. */
const DEFAULT_KEYWORDS = [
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

/** Fallback location scope when the settings store is empty — Washington
 *  State (on-site/hybrid inside the ~50-mi Tukwila radius) + explicit-US
 *  remote. See passesLocationFilter for the rule semantics. */
const DEFAULT_LOCATIONS = ['Washington', 'Remote'];

/**
 * Run every scraper in parallel, persist results, and return a summary.
 * Used by both the in-app "Refresh now" button and the cron worker.
 */
export async function runScan(): Promise<ScanResult[]> {
  const startedAt = new Date().toISOString();
  const { keywords, locations } = await getDashboardSettings();

  // First — expire postings older than 60 days so the dashboard doesn't
  // accumulate stale (likely-closed) roles forever. Idempotent; runs before
  // every scan (cron + manual). See `deactivateStaleJobs` for the rule.
  const deactivated = await deactivateStaleJobs(60);
  if (deactivated > 0) {
    console.info(`[scan] deactivated ${deactivated} stale job(s) older than 60 days`);
  }

  // Effective keywords: settings override; fall back to the project defaults.
  const effectiveKeywords = keywords.length ? keywords : DEFAULT_KEYWORDS;
  const effectiveLocations = locations.length ? locations : DEFAULT_LOCATIONS;

  // --- Aggregator API scrapers (run in parallel — each swallows its own
  // errors, so one slow/aborted source can't stall the others). ---
  // (HackerNews "Who is hiring?" and The Muse were dropped in the 2026-11
  // retarget: HN is SWE-only by format, and The Muse retired its public
  // jobs API — every endpoint now sits behind a Cloudflare challenge and
  // 404s. Both were verified dead/unfit in the 2026-11-28 ops health check.)
  // JSearch covers the big boards (Indeed/LinkedIn/ZipRecruiter upstream
  // via Google for Jobs) + staffing agencies — sanctioned-API access only;
  // direct scraping of those boards is prohibited by their ToS.
  const [remotive, adzuna, activeJobsDb, jsearch, usajobs] = await Promise.all([
    scrapeRemotive(effectiveKeywords),
    scrapeAdzuna(effectiveKeywords, effectiveLocations),
    scrapeActiveJobsDb(effectiveKeywords),
    scrapeJSearch(effectiveKeywords),
    scrapeUsaJobs(effectiveKeywords),
  ]);
  const results: ScraperResult[] = [remotive, adzuna, activeJobsDb, jsearch, usajobs];

  // --------- Direct career-page fetchers ---------
  // Split into two groups: API-based scrapers run in parallel (fast), while
  // Playwright-based in-house-portal scrapers share ONE browser instance
  // and must run sequentially (each navigation reuses the same Chromium).
  type CompanyWithCareer = TargetCompany & { career: NonNullable<TargetCompany['career']> };
  // Whitelist the ATS types the generic switch below can scrape. The
  // neogov/icims/uwhires entries (WA government + UW portals) get dedicated
  // adapter wiring as those scrapers land — they are NOT fetchable through
  // this switch.
  const DIRECT_ATS_TYPES: ReadonlySet<string> = new Set(['greenhouse', 'lever', 'ashby', 'workday']);
  const apiTargets = TARGET_COMPANIES.filter(
    (c): c is CompanyWithCareer => c.career != null && DIRECT_ATS_TYPES.has(c.career.type),
  );
  const playwrightTargets = TARGET_COMPANIES.filter(
    (
      c,
    ): c is CompanyWithCareer & {
      career: Extract<NonNullable<TargetCompany['career']>, { type: 'playwright' }>;
    } => c.career?.type === 'playwright',
  );

  const careerResults = await Promise.all(
    apiTargets.map(async (c): Promise<ScraperResult> => {
      // After the type guard above, c.career is non-null and not playwright.
      const career = c.career;
      switch (career.type) {
        case 'greenhouse':
          return scrapeGreenhouse(career.slug, c.name, effectiveKeywords);
        case 'lever':
          return scrapeLever(career.slug, c.name, effectiveKeywords);
        case 'ashby':
          return scrapeAshby(career.slug, c.name, effectiveKeywords);
        case 'workday':
          return scrapeWorkday(career.host, career.tenant, career.site, c.name, effectiveKeywords);
        // playwright handled separately below.
        case 'playwright':
          throw new Error('unreachable');
        default: {
          // neogov / icims / uwhires entries — dedicated adapter wiring
          // hasn't landed yet. Skip cleanly so a future targets.ts entry
          // can't crash the scan.
          const source = career.type;
          return { source, jobs: [], error: `${career.type} adapter not wired yet — skipped` };
        }
      }
    }),
  );
  results.push(...careerResults);

  // Playwright (serial) — one shared browser instance.
  // SKIPPED on Vercel serverless: the runtime has no writable/persistent
  // filesystem to hold the Chromium binary (`npx playwright install` can't
  // run, and bundling the ~300MB binary exceeds the serverless limits).
  // Enterprise portals (Amazon/Google/Microsoft/Starbucks) are scraped only
  // by the local `npm run scan` script in this path. On Vercel the same
  // companies are still surfaced via their ATS-API sourced rows where one
  // exists.
  const skipPlaywright = process.env.SKIP_PLAYWRIGHT === '1' || Boolean(process.env.VERCEL);
  if (skipPlaywright) {
    // One skip-marker per target so the UI shows every company was attempted;
    // the loop var isn't used in the body, hence the `_` prefix.
    for (const _target of playwrightTargets) {
      results.push({
        source: 'playwright',
        jobs: [],
        error: 'playwright source skipped (no browser binary available in serverless runtime)',
      });
    }
  } else {
    for (const c of playwrightTargets) {
      const career = c.career;
      results.push(await scrapePlaywright(career.adapter, c.name, effectiveKeywords));
    }
  }

  // --- Persist results into the DB ---
  // Apply the global location filter (WA / Seattle / Remote) BEFORE insert
  // so out-of-region roles never leak into the dashboard. Every scraper —
  // aggregators, ATS APIs, and Playwright adapters — funnels through here.
  // Batched upsert: one DB round-trip per ~100 rows instead of ~2 per job
  // (this was the main reason /api/cron timed out with a 504 on Vercel).
  const insertedBySource = new Map<string, number>();
  const rejectedByLocation = new Map<string, number>();
  const rejectedBySeniority = new Map<string, number>();
  /** Persist-phase failures per source (one bad chunk must not abort the scan). */
  const persistErrors: { source: string; message: string }[] = [];
  try {
    const toPersist: { source: string; job: RawJob }[] = [];
    for (const result of results) {
      for (const job of result.jobs) {
        if (!passesLocationFilter(job, effectiveLocations)) {
          rejectedByLocation.set(result.source, (rejectedByLocation.get(result.source) ?? 0) + 1);
          continue;
        }
        // Normalise country + seniority at the orchestrator chokepoint so
        // every persisted row has them even when a scraper didn't set them.
        // The scraper's value (more specific — e.g. Workday's JSON-LD
        // addressCountry) wins; we only fill in when it's missing.
        if (!job.country) {
          job.country = detectCountry(job.location);
        }
        if (!job.seniority) {
          job.seniority = detectSeniority(job.title);
        }
        // Career-stage gate — the target is entry / early-career IT roles.
        // Reject senior/lead/principal/staff/architect/manager/director
        // bands outright (a preferred cert in a non-senior posting is kept —
        // that lives in the description, not the band).
        if (job.seniority && EXCLUDED_SENIORITY.has(job.seniority)) {
          rejectedBySeniority.set(result.source, (rejectedBySeniority.get(result.source) ?? 0) + 1);
          continue;
        }
        // Stamp the canonical duplicate-group key so it persists at insert
        // time (avoids a per-request recomputation across the whole DB on
        // every agent query).
        if (!job.duplicateGroupKey) {
          job.duplicateGroupKey = computeDuplicateGroupKey({
            company: job.company,
            title: job.title,
            location: job.location,
            country: job.country,
            requisitionId: job.requisitionId,
          });
        }
        toPersist.push({ source: result.source, job });
      }
    }

    // Group by source so each chunk stays within one source's external-id
    // namespace (the DB unique constraint is on (source, externalId)).
    const bySource = new Map<string, RawJob[]>();
    for (const { source, job } of toPersist) {
      const list = bySource.get(source);
      if (list) list.push(job);
      else bySource.set(source, [job]);
    }

    for (const [source, jobs] of bySource) {
      try {
        const { inserted } = await upsertJobs(
          jobs.map((job) => ({
            externalId: String(job.externalId),
            source: job.source,
            company: job.company,
            companySlug: job.companySlug ?? null,
            title: job.title,
            url: job.url,
            location: job.location ?? null,
            workMode: job.workMode,
            salaryMin: job.salaryMin ?? null,
            salaryMax: job.salaryMax ?? null,
            salaryCurrency: job.salaryCurrency ?? null,
            salaryPeriod: job.salaryPeriod ?? null,
            postedAt: job.postedAt ?? null,
            closesAt: job.closesAt ?? null,
            tags: job.tags ?? [],
            isTargetCompany: isTargetCompany(job.company),
            // Pass through the detail fields so they persist alongside the
            // existing salary/location/source data. Sources that don't expose
            // them leave these as null cleanly. requisitionId is String()-ed
            // at the chokepoint — live source payloads occasionally ship the
            // id as a JSON number and the DB column is text.
            descriptionText: job.descriptionText ?? null,
            applyUrl: job.applyUrl ?? null,
            companyDomain: job.companyDomain ?? null,
            country: job.country ?? null,
            requisitionId: job.requisitionId != null ? String(job.requisitionId) : null,
            seniority: job.seniority ?? null,
            duplicateGroupKey: job.duplicateGroupKey ?? null,
            locationEligibility: computeLocationEligibility(
              job.country ?? null,
              job.location ?? null,
              job.workMode,
            ),
          })),
        );
        insertedBySource.set(source, inserted);
      } catch (err) {
        // Isolate persist failures per source so one malformed chunk can't
        // abort the whole scan (this bit us in prod: a numeric requisitionId
        // from one source threw and dropped every source after it).
        const message = (err as Error).message ?? String(err);
        console.error(`[scan] persist failed for ${source}: ${message}`);
        persistErrors.push({ source, message });
      }
    }
  } finally {
    // Always close the headless browser at the end of the scan so it doesn't
    // leak across cron runs. Safe if no Playwright scraper was invoked.
    await closeBrowser();
  }

  const finishedAt = new Date().toISOString();
  return results.map((r) => {
    const rejected = rejectedByLocation.get(r.source) ?? 0;
    const rejectedSenior = rejectedBySeniority.get(r.source) ?? 0;
    const errors: { source: string; message: string }[] = [];
    if (r.error) errors.push({ source: r.source, message: r.error });
    if (rejected > 0) {
      errors.push({
        source: r.source,
        message: `location filter rejected ${rejected} job${rejected === 1 ? '' : 's'} (allowed: ${effectiveLocations.join(', ')})`,
      });
    }
    if (rejectedSenior > 0) {
      errors.push({
        source: r.source,
        message: `seniority filter rejected ${rejectedSenior} job${rejectedSenior === 1 ? '' : 's'} (target: entry / early career)`,
      });
    }
    const persistError = persistErrors.find((e) => e.source === r.source);
    if (persistError) errors.push(persistError);
    return {
      startedAt,
      finishedAt,
      source: r.source,
      fetched: r.jobs.length,
      inserted: insertedBySource.get(r.source) ?? 0,
      errors,
    };
  });
}
