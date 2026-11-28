import type { JobSource } from '@jobhunt/shared';
import { config } from '../config.js';
import {
  detectCountry,
  detectSeniority,
  detectWorkMode,
  fetchJson,
  type RawJob,
  type ScraperResult,
} from './types.js';

/**
 * JSearch (OpenWeb Ninja) via RapidAPI — Google-for-Jobs upstream.
 * Docs: https://rapidapi.com/openweb-ninja-openweb-ninja-default/api/jsearch
 *
 * Why this source exists (2026-11): sanctioned coverage of the big boards
 * the dashboard deliberately does NOT scrape directly. Indeed / LinkedIn /
 * ZipRecruiter prohibit scraping, and GitHub Actions datacenter IPs get
 * blocked almost instantly — but Google for Jobs indexes postings from all
 * of them, including staffing agencies (Robert Half, TEKsystems, Insight
 * Global, …) that publish on the employers' behalf. The vendor does the
 * indexing; we consume an API. (JSearch previously served this app
 * 2025-2026-08 and was removed for upstream empty-result flakiness —
 * reintroduced 2026-11 by user request; same key, separate subscription.)
 *
 * QUOTA: BASIC (free) = 100 requests/month → ONE request per scan
 * (~3/day budget). `num_pages` stays 1 — it multiplies request cost.
 */

const API_BASE = 'https://jsearch.p.rapidapi.com/search';

interface JSearchJob {
  job_id?: string;
  employer_name?: string;
  job_title?: string;
  job_apply_link?: string;
  job_description?: string;
  job_is_remote?: boolean;
  job_location?: string;
  job_city?: string;
  job_state?: string;
  job_country?: string;
  job_min_salary?: number | null;
  job_max_salary?: number | null;
  job_salary_currency?: string | null;
  job_salary_period?: string | null;
  job_employment_type?: string | null;
  /** ISO 8601 UTC datetime ("2026-11-27T14:03:18.000Z") when available. */
  job_posted_at_datetime_utc?: string | null;
  /** Publisher ("Indeed.com", "ZipRecruiter", "Robert Half", …) — kept as a
   *  tag so the dashboard/agent can see which board indexed the posting. */
  job_publisher?: string | null;
}

interface JSearchResponse {
  status?: string;
  data?: JSearchJob[];
}

/** Strip HTML to plain text (JSearch descriptions are HTML). */
function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Coerce JSearch salary period ("yearly"/"monthly"/"hourly") → ours. */
function mapSalaryPeriod(period: string | null | undefined): 'year' | 'hour' | null {
  const p = period?.toLowerCase() ?? '';
  if (p.startsWith('year')) return 'year';
  if (p.startsWith('hour')) return 'hour';
  return null;
}

/** The search query is the whole harvest — one request per scan, so it has
 *  to recall broadly; precision comes from the WA radius filter + seniority
 *  gate downstream. Google-for-Jobs OR syntax supported by JSearch queries.
 *  Staffing agencies surface here too (they cross-post to Google for Jobs). */
function buildQuery(keywords: string[]): string {
  const cleaned = keywords.map((k) => k.replace(/["'()]/g, '').trim()).filter(Boolean);
  const core = cleaned.length
    ? cleaned.slice(0, 6).map((k) => `"${k}"`).join(' OR ')
    : '"IT support"';
  return `${core} jobs in Washington State`;
}

export async function scrapeJSearch(keywords: string[]): Promise<ScraperResult> {
  const source: JobSource = 'jsearch';
  if (!config.keys.jsearchRapidApiKey) {
    return { source, jobs: [], error: 'RAPIDAPI_KEY not configured (JSearch)' };
  }

  try {
    const url = new URL(API_BASE);
    url.searchParams.set('query', buildQuery(keywords));
    url.searchParams.set('page', '1');
    url.searchParams.set('num_pages', '1');
    // Fresh-only: the tank auto-deactivates at 60 days, so a month window
    // keeps the single request's ~10 rows worth their quota cost.
    url.searchParams.set('date_posted', 'month');
    url.searchParams.set('remote_jobs_only', 'false');

    const data = await fetchJson<JSearchResponse>(url.toString(), {
      headers: {
        'X-RapidAPI-Key': config.keys.jsearchRapidApiKey,
        'X-RapidAPI-Host': 'jsearch.p.rapidapi.com',
      },
    });

    const seen = new Set<string>();
    const jobs: RawJob[] = [];
    for (const r of data.data ?? []) {
      // Stable dedup: prefer the platform job id, else the apply link.
      const externalId = r.job_id ? String(r.job_id) : r.job_apply_link ?? '';
      if (!externalId || seen.has(externalId)) continue;
      seen.add(externalId);

      const title = r.job_title ?? 'Untitled';
      const descText = r.job_description ? stripTags(r.job_description) : '';
      const location =
        [r.job_city, r.job_state].filter(Boolean).join(', ') || r.job_location || null;

      jobs.push({
        source,
        externalId,
        company: r.employer_name ?? 'Unknown',
        title,
        url: r.job_apply_link ?? '',
        location,
        workMode: r.job_is_remote
          ? 'remote'
          : detectWorkMode([location, descText].filter(Boolean).join(' ')),
        salaryMin: r.job_min_salary ?? null,
        salaryMax: r.job_max_salary ?? null,
        salaryCurrency: r.job_salary_currency ?? null,
        salaryPeriod: mapSalaryPeriod(r.job_salary_period),
        postedAt: r.job_posted_at_datetime_utc
          ? new Date(r.job_posted_at_datetime_utc)
          : null,
        tags: [r.job_publisher, r.job_employment_type].filter(Boolean) as string[],
        descriptionText: descText || null,
        applyUrl: r.job_apply_link ?? null,
        requisitionId: r.job_id ? String(r.job_id) : null,
        // Queries are pinned to Washington State, but the upstream index is
        // US-wide — detectCountry() keeps us honest about what actually came
        // back; the location filter rejects the rest.
        country: detectCountry(location) ?? 'US',
        seniority: detectSeniority(title),
      });
    }

    return { source, jobs };
  } catch (err) {
    return { source, jobs: [], error: (err as Error).message };
  }
}
