/**
 * Target companies and how to fetch their jobs.
 *
 * 2026-11 RETARGET: the dashboard now harvests early-career IT-support roles
 * in Washington State. This list is the WA-employer watchlist — hospitals,
 * universities, state/local government, credit unions, aerospace, and large
 * regional employers with real IT organisations.
 *
 * ┌──────────────────────────────────────────────────────────────────────┐
 * │ HOW TO ADD A COMPANY                                                 │
 * ├──────────────────────────────────────────────────────────────────────┤
 * │ 1. Find the company's ATS form by opening its careers page:          │
 * │     • "boards.greenhouse.io/<slug>"     → greenhouse                  │
 * │     • "jobs.lever.co/<slug>"            → lever                       │
 * │     • "jobs.ashbyhq.com/<slug>"         → ashby                       │
 * │     • "<co>.wd1.myworkdayjobs.com/..."  → workday (auth-walled)      │
 * │     • governmentjobs.com/<agency>       → neogov adapter (todo)      │
 * │     • "<co>.icims.com/..."              → icims adapter (todo)        │
 * │     • uwhires.admin.washington.edu      → uwhires adapter (todo)     │
 * │     • custom-built portal (no JSON)     → playwright adapter (see 2) │
 * │                                                                       │
 * │ 2. Append an entry to TARGET_COMPANIES below using one of the        │
 * │    TEMPLATE_* blocks at the bottom of this file.                     │
 * │                                                                       │
 * │ 3. If using a new playwright adapter:                                 │
 * │     a. add `'yourcompany'` to `PlaywrightAdapter` below                │
 * │     b. implement `yourcompany` in server/src/scrapers/playwright/    │
 * │     c. register it in server/src/scrapers/playwright/index.ts        │
 * │                                                                       │
 * │ 4. That's it — `npm run scan` picks up the new entry on next run.   │
 * │    No build step, no migration, no restart needed in dev.            │
 * └──────────────────────────────────────────────────────────────────────┘
 *
 * Companies without a `career` entry get the ★ Watchlist badge in the UI
 * when an aggregator (Adzuna / Active Jobs DB / Remotive) returns a matching
 * role by name — see `isTargetCompany()` at the bottom. The location filter
 * still applies to every row, so a badge-matched posting outside the
 * Tukwila radius never enters the tank.
 *
 * NOTE on matchNames: matching is a case-insensitive SUBSTRING test against
 * scraped company names — prefer specific phrases over short tokens
 * ("rei" would match "freight"; "providence" alone would match
 * Providence RI employers).
 */

export interface TargetCompany {
  name: string;
  /** Substrings matched case-insensitively against scraped company names.
   *  Include plausible variants: 'uw medicine' + 'university of washington'. */
  matchNames: string[];
  career?:
    | { type: 'greenhouse'; slug: string }
    | { type: 'lever'; slug: string }
    | { type: 'ashby'; slug: string }
    | { type: 'workday'; host: string; tenant: string; site: string }
    | { type: 'neogov'; agency: string }
    | { type: 'icims'; tenant: string }
    | { type: 'uwhires' }
    /** In-house portal scraped via a headless browser. */
    | { type: 'playwright'; adapter: PlaywrightAdapter };
}

/**
 * Every in-house career portal that has a Playwright adapter implemented.
 * Add new adapter slugs here when you build a working DOM extractor in
 * server/src/scrapers/playwright/<name>.ts.
 */
export type PlaywrightAdapter =
  // ✅ Verified working (live DOM confirmed 2026-07-28) — retargeted to
  // IT-support reqs via the settings-store keywords (no code change needed).
  | 'amazon'
  // 🚧 Implemented but DOM selector unverified — adapters return [] gracefully.
  // To enable: verify the adapter against the live site, then move the slug
  // above and add a `career` entry to TARGET_COMPANIES using it.
  // (Per agents.md: do NOT re-enable without re-deriving live DOM selectors.)
  | 'starbucks'
  | 'microsoft'
  | 'google';

export const TARGET_COMPANIES: TargetCompany[] = [
  // ═══════════════════════════════════════════════════════════════════════
  // Direct-scrape targets
  // ═══════════════════════════════════════════════════════════════════════
  // Amazon.jobs is a custom in-house portal — the verified Playwright
  // adapter searches it with the settings-store keywords, so the retarget
  // to IT-support reqs happens via config, not code.
  {
    name: 'Amazon',
    matchNames: ['amazon', 'aws', 'amazon web services'],
    career: { type: 'playwright', adapter: 'amazon' },
  },
  // NeoGov (governmentjobs.com) hosts most WA local-government postings
  // (City of Seattle, King County, …). Adapter pending (todo) — until it
  // lands, NeoGov rows surface via the aggregators + badge match.
  // TEMPLATE: { name: 'City of Seattle', matchNames: ['city of seattle'], career: { type: 'neogov', agency: 'seattle' } },

  // ═══════════════════════════════════════════════════════════════════════
  // Badge-only — healthcare systems (huge IT + helpdesk orgs)
  // ═══════════════════════════════════════════════════════════════════════
  {
    name: 'UW Medicine',
    matchNames: ['uw medicine', 'university of washington medical'],
  },
  {
    name: 'University of Washington',
    matchNames: ['university of washington', 'uw bothell', 'uw tacoma'],
  },
  { name: 'Seattle Children\'s', matchNames: ['seattle children'] },
  {
    name: 'Providence Swedish',
    matchNames: [
      'providence swedish',
      'providence health',
      'swedish medical center',
      'swedish health',
    ],
  },
  { name: 'MultiCare', matchNames: ['multicare'] },
  {
    name: 'Virginia Mason Franciscan Health',
    matchNames: ['virginia mason', 'chi franciscan', 'commonspirit'],
  },
  { name: 'Overlake Medical Center', matchNames: ['overlake medical'] },
  { name: 'EvergreenHealth', matchNames: ['evergreenhealth', 'evergreen health'] },
  { name: 'Kaiser Permanente Washington', matchNames: ['kaiser permanente'] },
  { name: 'Fred Hutchinson Cancer Center', matchNames: ['fred hutch', 'fred hutchinson'] },

  // ═══════════════════════════════════════════════════════════════════════
  // Badge-only — universities & colleges
  // ═══════════════════════════════════════════════════════════════════════
  { name: 'Washington State University', matchNames: ['washington state university'] },
  { name: 'Seattle University', matchNames: ['seattle university'] },
  { name: 'Seattle Pacific University', matchNames: ['seattle pacific'] },
  { name: 'Bellevue College', matchNames: ['bellevue college'] },
  { name: 'Edmonds College', matchNames: ['edmonds college', 'edmonds community college'] },
  { name: 'Green River College', matchNames: ['green river college'] },

  // ═══════════════════════════════════════════════════════════════════════
  // Badge-only — state & local government (federal flows through USAJOBS)
  // ═══════════════════════════════════════════════════════════════════════
  { name: 'State of Washington', matchNames: ['state of washington', 'washington state'] },
  { name: 'City of Seattle', matchNames: ['city of seattle'] },
  { name: 'King County', matchNames: ['king county'] },
  { name: 'Snohomish County', matchNames: ['snohomish county'] },
  { name: 'Pierce County', matchNames: ['pierce county'] },
  { name: 'City of Bellevue', matchNames: ['city of bellevue'] },
  { name: 'City of Tacoma', matchNames: ['city of tacoma'] },
  { name: 'City of Everett', matchNames: ['city of everett'] },
  { name: 'Sound Transit', matchNames: ['sound transit'] },
  { name: 'Pierce Transit', matchNames: ['pierce transit'] },
  { name: 'Port of Seattle', matchNames: ['port of seattle'] },
  { name: 'Port of Tacoma / NW Seaport', matchNames: ['port of tacoma', 'nw seaport'] },
  {
    name: 'WA Administrative Office of the Courts',
    matchNames: ['administrative office of the courts'],
  },
  { name: 'Seattle Public Schools', matchNames: ['seattle public schools'] },
  { name: 'Tacoma Public Schools', matchNames: ['tacoma public schools'] },
  {
    name: 'Lake Washington School District',
    matchNames: ['lake washington school district'],
  },

  // ═══════════════════════════════════════════════════════════════════════
  // Badge-only — credit unions & regional banks
  // ═══════════════════════════════════════════════════════════════════════
  { name: 'BECU', matchNames: ['becu'] }, // HQ in Tukwila
  { name: 'Sound Credit Union', matchNames: ['sound credit union'] },
  { name: 'First Tech Federal Credit Union', matchNames: ['first tech federal'] },
  { name: 'WaFd Bank', matchNames: ['wafd', 'washington federal'] },
  { name: 'Columbia Banking System', matchNames: ['columbia banking'] },
  { name: 'Heritage Bank NW', matchNames: ['heritage bank'] },

  // ═══════════════════════════════════════════════════════════════════════
  // Badge-only — aerospace, industrial & large regional employers
  // ═══════════════════════════════════════════════════════════════════════
  { name: 'Boeing', matchNames: ['boeing'] },
  { name: 'Blue Origin', matchNames: ['blue origin'] }, // Kent
  { name: 'SpaceX', matchNames: ['spacex'] }, // Redmond + Kent facilities
  { name: 'Alaska Airlines', matchNames: ['alaska airlines', 'alaska air group'] },
  { name: 'PACCAR', matchNames: ['paccar'] }, // Bellevue
  { name: 'Weyerhaeuser', matchNames: ['weyerhaeuser'] },
  { name: 'Costco', matchNames: ['costco'] }, // Issaquah HQ, large IT org
  { name: 'Nordstrom', matchNames: ['nordstrom'] },
  { name: 'REI', matchNames: ['rei co-op', 'rei coop', 'recreational equipment'] },
  { name: 'Expedia Group', matchNames: ['expedia'] },
  { name: 'Zillow', matchNames: ['zillow'] },
  { name: 'F5', matchNames: ['f5 networks', 'f5, inc'] },
  { name: 'Smartsheet', matchNames: ['smartsheet'] }, // Bellevue
  { name: 'T-Mobile', matchNames: ['t-mobile'] }, // Bellevue campus

  // ═══════════════════════════════════════════════════════════════════════
  // Badge-only — IT staffing agencies (added 2026-11 by user request)
  // ═══════════════════════════════════════════════════════════════════════
  // Agencies cross-post their client roles to the boards the aggregators
  // index (Indeed/LinkedIn/ZipRecruiter via JSearch/Active Jobs DB), so
  // these badge-match by name without any direct scraping. Agency rows are
  // LEADS on behalf of the real employer — the downstream agent
  // verification step resolves the true employer and posting. matchNames
  // stay specific (bare "volt" would match "volunteer"; bare "apex" would
  // match half of tech).
  { name: 'Robert Half', matchNames: ['robert half'] },
  { name: 'Insight Global', matchNames: ['insight global'] },
  { name: 'Kforce', matchNames: ['kforce'] },
  { name: 'TEKsystems', matchNames: ['teksystems'] },
  { name: 'Allegis Group / Aerotek / Actalent', matchNames: ['allegis group', 'aerotek', 'actalent'] },
  { name: 'Randstad', matchNames: ['randstad'] },
  { name: 'Adecco / Akkodis', matchNames: ['adecco', 'akkodis', 'modis'] },
  { name: 'ManpowerGroup', matchNames: ['manpower', 'manpowergroup'] },
  { name: 'Apex Systems', matchNames: ['apex systems'] },
  { name: 'Collabera', matchNames: ['collabera'] },

  // ═══════════════════════════════════════════════════════════════════════
  // Badge-only mega-tech (Playwright adapters exist but are DISABLED per
  // agents.md — never re-enable without re-deriving the live DOM selectors).
  // ═══════════════════════════════════════════════════════════════════════
  { name: 'Microsoft', matchNames: ['microsoft', 'msft', 'azure'] },
  { name: 'Starbucks', matchNames: ['starbucks', 'sbux'] },
  { name: 'Google', matchNames: ['google', 'alphabet', 'google llc', 'youtube'] },

  // ═══════════════════════════════════════════════════════════════════════
  // TEMPLATE BLOCKS — uncomment & edit to add a new company
  // ═══════════════════════════════════════════════════════════════════════
  // TEMPLATE_GREENHOUSE
  // { name: 'Example', matchNames: ['example'], career: { type: 'greenhouse', slug: 'example' } },
  //
  // TEMPLATE_ASHBY
  // { name: 'Example', matchNames: ['example'], career: { type: 'ashby', slug: 'example' } },
  //
  // TEMPLATE_LEVER
  // { name: 'Example', matchNames: ['example'], career: { type: 'lever', slug: 'example' } },
  //
  // TEMPLATE_WORKDAY
  // { name: 'Example', matchNames: ['example'], career: { type: 'workday', host: 'https://example.wd1.myworkdayjobs.com', tenant: 'example', site: 'Careers' } },
  //
  // TEMPLATE_NEOGOV (WA local government — governmentjobs.com)
  // { name: 'Example', matchNames: ['example'], career: { type: 'neogov', agency: 'example' } },
  //
  // TEMPLATE_ICIMS
  // { name: 'Example', matchNames: ['example'], career: { type: 'icims', tenant: 'example' } },
  //
  // TEMPLATE_UWHIRES (University of Washington staff portal)
  // { name: 'UW', matchNames: ['university of washington'], career: { type: 'uwhires' } },
  //
  // TEMPLATE_PLAYWRIGHT (in-house portal — see "HOW TO ADD A COMPANY" at top)
  // { name: 'Example', matchNames: ['example'], career: { type: 'playwright', adapter: 'examplename' } },
  //
  // TEMPLATE_BADGE_ONLY (no direct scrape, matches against aggregators by name)
  // { name: 'Example', matchNames: ['example'] },
];

export function isTargetCompany(name: string): boolean {
  const lower = name.toLowerCase();
  return TARGET_COMPANIES.some((c) => c.matchNames.some((m) => lower.includes(m.toLowerCase())));
}
