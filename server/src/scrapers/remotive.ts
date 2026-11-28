import type { JobSource } from '@jobhunt/shared';
import {
  detectCountry,
  matchesAny,
  detectSeniority,
} from './types.js';
import { fetchJson, type RawJob, type ScraperResult } from './types.js';

/**
 * Remotive — free remote-jobs API, no key.
 * Docs: https://remotive.com/api-documentation
 * Always remote. We pull the IT-adjacent categories and filter by our
 * keywords list (OR semantics, title + tags).
 *
 * 2026-11 retarget: IT-support roles land in Remotive's "customer-support"
 * category (help desk / IT support) and, less often, "devops" (junior
 * sysadmin / NOC). The old hard-coded "software-dev" category was pure SWE.
 */
interface RemotiveJob {
  id: number;
  title: string;
  company_name: string;
  url: string;
  candidate_required_location?: string;
  salary?: string;
  publication_date?: string;
  tags?: string[];
  /** Plain-text job description (HTML-stripped by Remotive). */
  description?: string;
}

/** Remotive category slugs queried for IT-support candidates. */
const REMOTIVE_CATEGORIES = ['customer-support', 'devops'] as const;

export async function scrapeRemotive(keywords: string[]): Promise<ScraperResult> {
  const source: JobSource = 'remotive';
  try {
    const responses = await Promise.all(
      REMOTIVE_CATEGORIES.map((category) =>
        fetchJson<{ jobs: RemotiveJob[] }>(
          `https://remotive.com/api/remote-jobs?category=${category}`,
        ).catch(() => ({ jobs: [] as RemotiveJob[] })),
      ),
    );
    // Merge categories, dedupe by id (a job can belong to one category, but
    // keep the guard cheap in case Remotive cross-lists).
    const seen = new Set<number>();
    const all: RemotiveJob[] = [];
    for (const data of responses) {
      for (const j of data.jobs ?? []) {
        if (seen.has(j.id)) continue;
        seen.add(j.id);
        all.push(j);
      }
    }
    // Search across title AND tags. Remotive tags carry the tech stack
    // (e.g. ["helpdesk","zendesk"]) — title-only filtering was rejecting
    // generic-role postings, which is exactly why Remotive used to return 0.
    const filtered = all.filter((j) => {
      const haystack = [j.title, ...(j.tags ?? [])].join(' ');
      return matchesAny(haystack, keywords);
    });
    const jobs: RawJob[] = filtered.map((j) => ({
      source,
      externalId: String(j.id),
      company: j.company_name,
      title: j.title,
      url: j.url,
      location: j.candidate_required_location ?? 'Remote',
      workMode: 'remote' as const,
      postedAt: j.publication_date ? new Date(j.publication_date) : null,
      tags: j.tags ?? [],
      // Remotive rarely exposes structured salary — honour the "N/A when not posted" rule.
      // Remotive's `url` is the apply page (a stable Remotive-hosted details/apply page).
      applyUrl: j.url ?? null,
      requisitionId: j.id != null ? String(j.id) : null,
      descriptionText: j.description?.trim() || null,
      // candidate_required_location is a region/country free-text — country may
      // resolve when it explicitly states one ("USA Only", "Americas Only"
      // remain null since "Americas" isn't a country).
      country: detectCountry(j.candidate_required_location),
      seniority: detectSeniority(j.title),
    }));
    return { source, jobs };
  } catch (err) {
    return { source, jobs: [], error: (err as Error).message };
  }
}
