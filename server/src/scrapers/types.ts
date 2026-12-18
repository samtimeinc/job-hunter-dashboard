import type { JobSource, WorkMode } from '@jobhunt/shared';

// Import the eligibility helpers for local use (RawJob below references the
// Seniority type) AND re-export the full set so scrapers can import every
// helper from './types.js' (matchesAny, detectWorkMode, detectCountry,
// detectSeniority, computeLocationEligibility, WA radius helpers).
import {
  detectCountry,
  isWaOutOfRadiusLocation,
  isWaRadiusLocation,
  type Seniority,
} from './eligibility.js';
export {
  detectCountry,
  computeLocationEligibility,
  detectSeniority,
  isWaRadiusLocation,
  isWaOutOfRadiusLocation,
  hasWaStateContext,
  EXCLUDED_SENIORITY,
} from './eligibility.js';
export type { Seniority, LocationEligibility } from './eligibility.js';

/** Single normalised posting produced by every scraper. */
export interface RawJob {
  source: JobSource;
  /** Source-provided id, combined with source for dedup. */
  externalId: string;
  company: string;
  companySlug?: string;
  title: string;
  url: string;
  location?: string | null;
  workMode: WorkMode;
  salaryMin?: number | null;
  salaryMax?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: 'year' | 'hour' | null;
  postedAt?: Date | null;
  /** Optional: when the posting stops accepting applications. Only set when
   *  the source genuinely publishes a closing date (USAJOBS
   *  ApplicationCloseDate, Workday JSON-LD validThrough, NeoGov/UWHires
   *  when those adapters land). Never fabricated. */
  closesAt?: Date | null;
  tags?: string[];
  /** Optional: direct application URL from source (e.g., iCIMS apply_url) */
  applyUrl?: string | null;
  /** Optional: company domain for constructing likely URLs */
  companyDomain?: string | null;
  /** Optional: plain-text description as provided/normalised by the source.
   *  Must only be set when the source genuinely returns description text —
   *  never fabricate. (The old descriptionHtml field was dropped 2026-11 —
   *  it doubled storage for no consumer value.) */
  descriptionText?: string | null;
  /** Optional: normalised ISO-2 country code derived from the location
   *  string ("US"/"CA"/"IN"/…). Null when no confident signal is present.
   *  Populated by the scraper when the source exposes a structured country
   *  (e.g. Active Jobs DB locations_derived, Workday JSON-LD addressCountry),
   *  otherwise by detectCountry() in the orchestrator. */
  country?: string | null;
  /** Optional: source-provided requisition ID — a stable per-position id
   *  that survives URL rewrites (e.g. Workday's bulletFields[0] = "JR11114",
   *  Greenhouse job.id, Lever posting.id). Used to build the canonical
   *  duplicate-group key (separate from `externalId`, which is the URL
   *  slug used for DB dedup). */
  requisitionId?: string | null;
  /** Optional: canonical duplicate-group key. Set by the orchestrator so
   *  every persisted row has one (see db/queries/dedupe.ts). */
  duplicateGroupKey?: string | null;
  /** Optional: heuristic seniority band (intern/entry/mid/senior/staff/
   *  manager/director). Set by the scraper or filled by the orchestrator. */
  seniority?: Seniority | null;
}

export interface ScraperResult {
  source: JobSource;
  jobs: RawJob[];
  /** Empty when scraper ran cleanly. */
  error?: string;
}

/** Shared, resilient fetch wrapper with a sane timeout. */
export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10_000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: { Accept: 'application/json', ...(init.headers ?? {}) },
    });
    if (!res.ok) {
      // Include the response body's message when there is one — provider
      // errors (RapidAPI quota/plan 429s, ATS 4xx JSON) carry the actual
      // reason there, and a bare "HTTP 429" sent us chasing the wrong theory
      // for a day (2026-11-28).
      const body = await res.text().catch(() => '');
      let detail = '';
      if (body) {
        try {
          const parsed = JSON.parse(body) as { message?: string; error?: string };
          detail = parsed.message ?? parsed.error ?? '';
        } catch {
          detail = body.slice(0, 200);
        }
        detail = detail ? ` — ${detail}` : ` — ${body.slice(0, 200)}`;
      }
      throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}${detail}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Detect work-mode keywords from arbitrary location/free-text. */
export function detectWorkMode(text: string | null | undefined): WorkMode {
  if (!text) return 'unknown';
  const t = text.toLowerCase();
  if (/\bremote\b/.test(t)) return 'remote';
  if (/\bhybrid\b/.test(t)) return 'hybrid';
  if (/\bonsite|on-site|in[- ]office\b/.test(t)) return 'onsite';
  return 'unknown';
}

/** Returns true if any needle appears as a case-insensitive substring. */
export function matchesAny(text: string, needles: string[]): boolean {
  return needles.some((n) => text.toLowerCase().includes(n.toLowerCase()));
}

/**
 * Location filter — applied to every RawJob before it's persisted.
 *
 * Target (2026-11 retarget): early-career IT roles in Washington State.
 * On-site/hybrid roles must sit within ~50 driving miles of Tukwila, WA;
 * remote roles are accepted unless they carry a confident non-US signal
 * (bare "Remote" passes here — the dashboard is the permissive tier; the
 * agent-facing `computeLocationEligibility` bucket is strict).
 *
 * Semantics driven by the settings-store `locations` list:
 *  - token "Remote" enables the remote rule (explicit non-US remote → reject).
 *  - token "Washington"/"WA" enables the WA on-site rule: the location must
 *    name a place inside the Tukwila radius (see eligibility.ts lists — the
 *    single shared source of truth so dashboard filter and agent eligibility
 *    can't drift). Tri-Cities and other out-of-radius WA cities are rejected.
 *    Bare "Washington"/"WA" with no city is REJECTED for on-site/hybrid —
 *    we can't confirm the radius, and we never infer location from an
 *    employer HQ or a regional label.
 *  - "Washington, DC" never passes (classic false positive on "washington").
 *  - Geography beats a claimed work mode: when the location string itself
 *    names a confident out-of-radius place (Washington DC, Spokane, …), the
 *    job rejects even if workMode says "remote" — that flag is routinely
 *    derived from description text or an aggregator boolean, and it was
 *    wrong about every DC on-site help-desk row that polluted the tank
 *    (2026-12). Only a location that ITSELF says "remote" ("Remote —
 *    Washington, DC", i.e. US-remote with a DC HQ) keeps the bypass.
 *  - Any other token = plain case-insensitive substring match (escape hatch).
 *
 * Jobs with no location AND no remote signal are REJECTED — ambiguous noise.
 */
export function passesLocationFilter(job: RawJob, allowed: string[]): boolean {
  if (allowed.length === 0) return true; // Filter disabled → accept everything.

  const locationText = (job.location ?? '').toLowerCase();
  const locationSaysRemote = /\bremote\b/.test(locationText);
  const isRemote = job.workMode === 'remote' || locationSaysRemote;
  const tokens = allowed.map((a) => a.toLowerCase());
  const remoteAllowed = tokens.includes('remote');
  const waAllowed = tokens.some((t) => t === 'washington' || t === 'wa');

  if (isRemote) {
    if (!remoteAllowed) return false;
    // Reject remotes with a confident non-US signal ("Remote - Canada").
    // The country may not be normalised yet at filter time — fall back to
    // detection on the raw location string.
    const country = job.country ?? detectCountry(job.location);
    if (country && country !== 'US') return false;
    // Geography veto: a work site named in the location string outranks a
    // "remote" claim that comes only from workMode/description text. The
    // strict tier (computeLocationEligibility) already had this precedence —
    // DC before remote — so this aligns the permissive tier with it.
    if (!locationSaysRemote && isWaOutOfRadiusLocation(locationText)) return false;
    return true;
  }

  if (!waAllowed) {
    // No WA token configured — fall back to plain substring semantics so
    // custom tokens keep working.
    return tokens.some((t) => t && locationText.includes(t));
  }

  // WA on-site/hybrid: must name a place inside the ~50-driving-mile
  // Tukwila radius. Out-of-radius WA places (Tri-Cities, Spokane, Vancouver
  // WA, …) and DC are rejected first so a location naming both can't slip
  // through ("King County" + "Spokane" → reject).
  if (isWaOutOfRadiusLocation(locationText)) return false;
  if (isWaRadiusLocation(locationText)) return true;

  // Bare "Washington" / "WA" (no city) or an unrecognised location —
  // can't confirm the radius, reject. Better to miss a role than to fill
  // the tank with out-of-radius noise.
  return false;
}
