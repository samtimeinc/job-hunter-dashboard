import type { JobSource } from '@jobhunt/shared';
import { config } from '../config.js';
import {
  detectSeniority,
  detectWorkMode,
  fetchJson,
  type RawJob,
  type ScraperResult,
} from './types.js';

/**
 * USAJOBS — official US federal government job board.
 *
 * API (free tier, developer.usajobs.gov) requires:
 *   - Authorization-Key header (USAJOBS_API_KEY)
 *   - Host: data.usajobs.gov
 *   - User-Agent: <your-email> (their rate-limit policy)
 *
 * Distinctive value: cleared/contractor roles (AWS Federal, Microsoft
 * Federal, Boeing, defense contractors) and genuine SWE roles at agencies
 * like SSA, NASA, GSA that don't appear on any commercial aggregator.
 *
 * Response content-type is `application/hr+json` (not `application/json`),
 * but the body is standard JSON — fetchJson handles it correctly.
 */

const API_BASE = 'https://data.usajobs.gov/api/search';

interface UsaJobsDescriptor {
  PositionID?: string;
  PositionTitle?: string;
  OrganizationName?: string;
  PositionLocationDisplay?: string;
  PositionURI?: string;
  /** USAJOBS wraps HTML content in a UserArea.Details string. */
  UserArea?: { Details?: string };
  PublicationStartDate?: string;
  /** ISO-8601 datetime — "Last date applications will be accepted". The one
   *  structured closing date in the whole harvest (most ATS sources never
   *  publish one). Also present: PositionEndDate (posting removal date) —
   *  we prefer the application close. */
  ApplicationCloseDate?: string;
  /** "Yes"/"No" strings for remote/telework eligibility. */
  PositionSchedule?: Array<{ Name?: string }>;
  JobCategory?: Array<{ Name?: string }>;
}

interface UsaJobsResultItem {
  MatchedObjectId?: string;
  MatchedObjectDescriptor?: UsaJobsDescriptor;
}

interface UsaJobsResponse {
  SearchResult?: {
    SearchResultCount?: number;
    SearchResultCountAll?: number;
    SearchResultItems?: UsaJobsResultItem[];
  };
}

/** Strip HTML to plain text. */
function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function scrapeUsaJobs(keywords: string[]): Promise<ScraperResult> {
  const source: JobSource = 'usajobs';
  if (!config.keys.usajobsApiKey) {
    return { source, jobs: [], error: 'USAJOBS_API_KEY not configured' };
  }

  try {
    // USAJOBS ANDs space-separated keywords — one combined query of the
    // whole keyword list matches nothing (verified 2026-11-28: the SWE-era
    // joined query returned 0 results with HTTP 200). Query each keyword
    // separately in parallel and merge by id; each request failing cleanly
    // contributes 0 rows. The cap only bounds the per-scan request fan-out
    // (one API call per keyword) — keep it ≥ the settings list length so no
    // role family silently drops out.
    const headers = {
      'Authorization-Key': config.keys.usajobsApiKey,
      Host: 'data.usajobs.gov',
      'User-Agent': 'jobhunt-dashboard@github.com',
      Accept: 'application/json',
    };
    const perKeyword = await Promise.all(
      keywords.slice(0, 20).map((kw) =>
        fetchJson<UsaJobsResponse>(
          `${API_BASE}?Keyword=${encodeURIComponent(kw)}&ResultsPerPage=50`,
          { headers },
        ).catch(() => null),
      ),
    );

    const seen = new Set<string>();
    const jobs: RawJob[] = [];
    for (const data of perKeyword) {
      for (const item of data?.SearchResult?.SearchResultItems ?? []) {
        const desc = item.MatchedObjectDescriptor;
        if (!desc) continue;
        // Coerce defensively — PositionID/MatchedObjectId occasionally arrive
        // as a JSON number depending on the agency record, and downstream code
        // (dedupe key, DB text column) requires a string.
        const id = String(desc.PositionID ?? item.MatchedObjectId ?? '');
        if (!id || seen.has(id)) continue;
        seen.add(id);

        const detailHtml = desc.UserArea?.Details;
        // Details is usually an HTML string but some agency records ship a
        // non-string (this class of payload also produced the numeric-id
        // crash fixed 2026-11-28). Coerce defensively.
        const detailText = typeof detailHtml === 'string' ? stripTags(detailHtml) : '';

        // Federal job listings include job-category tags (e.g. "Information
        // Technology Management", "2210 series") — these are genuinely useful
        // for relevance and distinct from the generic aggregator tags.
        const categories = (desc.JobCategory ?? [])
          .map((c) => c.Name)
          .filter(Boolean) as string[];

        jobs.push({
          source,
          externalId: id,
          company: desc.OrganizationName ?? 'US Federal Government',
          title: desc.PositionTitle ?? 'Untitled',
          url: desc.PositionURI ?? `https://www.usajobs.gov/job/${id}`,
          location: desc.PositionLocationDisplay ?? null,
          // Federal jobs are mostly onsite (cleared facilities), but some
          // have telework/remote eligibility that USAJOBS signals via
          // PositionSchedule. Fall back to detectWorkMode.
          workMode: detectWorkMode(detailText),
          postedAt: desc.PublicationStartDate ? new Date(desc.PublicationStartDate) : null,
          // Real closing date — powers the honest "closing soon" panel and
          // the agent's closing_soon sort. Null when the announcement has
          // no published close.
          closesAt: desc.ApplicationCloseDate ? new Date(desc.ApplicationCloseDate) : null,
          tags: categories.slice(0, 12),
          descriptionText: detailText || null,
          applyUrl: desc.PositionURI ?? null,
          requisitionId: id,
          // USAJOBS is queried without a country filter, but every fed posting
          // is intrinsically a US position; country is always 'US'.
          country: 'US',
          seniority: detectSeniority(desc.PositionTitle),
        });
      }
    }

    return { source, jobs };
  } catch (err) {
    return { source, jobs: [], error: (err as Error).message };
  }
}
