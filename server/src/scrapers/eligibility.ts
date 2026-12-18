/**
 * Country detection + location-eligibility normalisation.
 *
 * Why this exists: the user's search target is **United States / Seattle / U.S.
 * remote jobs**, but the raw `location` field that every scraper surfaces is
 * mixed free-text — sometimes a city, sometimes a full "City, ST, Country"
 * string, sometimes just "Remote", sometimes a country like "Canada". The
 * bug surfaced against production Workday data: Canadian remote roles were
 * being treated the same as U.S.-eligible remote roles because the only
 * signal we had was the word "Remote".
 *
 * This module exports two pure functions used everywhere a location shows up:
 *
 *   • `detectCountry(location)` – best-effort extraction of a normalised
 *      ISO-2 country code (`'US'`, `'CA'`, `'IN'`, …) or `null` when
 *      undeterminable. Includes explicit country + province + city lists so
 *      we never confuse "WA" (Washington state) with a country, nor "Georgia"
 *      (US state) with the country Georgia.
 *
 *   • `computeLocationEligibility(...)` – maps a (country, free-text location)
 *      pair to one of three buckets an agent can route on:
 *        - `'eligible'`   – clearly within the target markets.
 *        - `'ineligible`' – clearly outside (e.g. Canada-Remote when only US
 *                           is configured as eligible).
 *        - `'unknown'`    – ambiguous; needs human review.
 *
 * The eligibility decision is policy-driven (target countries in
 * `ELIGIBLE_COUNTRIES`), NOT hard-coded to "US only" — the rule travels with
 * the code so it stays testable and obvious. Adding a market (e.g. opening
 * Canada-Remote) is a one-line edit.
 */

/** ISO-style country codes we explicitly recognise from location free-text.
 *  Anything not in this map falls back to name-based detection, then null. */
const COUNTRY_KEYWORDS: ReadonlyArray<{ code: string; names: readonly string[] }> = [
  {
    code: 'US',
    names: ['united states of america', 'united states', 'usa', 'u.s.a.', 'u.s.'],
  },
  { code: 'CA', names: ['canada'] },
  { code: 'GB', names: ['united kingdom', 'uk', 'u.k.', 'england', 'scotland', 'wales'] },
  { code: 'IE', names: ['ireland'] },
  { code: 'DE', names: ['germany', 'deutschland'] },
  { code: 'FR', names: ['france'] },
  { code: 'NL', names: ['netherlands', 'holland'] },
  { code: 'ES', names: ['spain', 'españa'] },
  { code: 'PT', names: ['portugal'] },
  { code: 'IN', names: ['india', 'bharat'] },
  { code: 'AU', names: ['australia'] },
  { code: 'NZ', names: ['new zealand'] },
  { code: 'SG', names: ['singapore'] },
  { code: 'JP', names: ['japan', 'nihon'] },
  { code: 'MX', names: ['mexico', 'méxico'] },
  { code: 'BR', names: ['brazil', 'brasil'] },
];

/** ISO-2 country codes this user's search considers eligible. Edit this set
 *  to add/remove target markets (e.g. open up Canada-Remote by adding 'CA').
 *
 *  IMPORTANT: this is about LOCATION ELIGIBILITY, which is narrower than the
 *  dashboard location filter (`passesLocationFilter`). The dashboard filter
 *  lets "Remote" through as a wildcard (intentional — the dashboard is for
 *  browsing). The eligibility signal here is stricter and used by the agent
 *  API so an automated workflow can confidently route only in-target postings. */
export const ELIGIBLE_COUNTRIES: ReadonlySet<string> = new Set(['US']);

/** Canadian province / territory abbreviations used standalone in locations
 *  ("Vancouver, BC", "Toronto, ON"). Maps unambiguously to Canada. */
const CA_PROVINCE_TOKENS: ReadonlySet<string> = new Set([
  'ab', // Alberta
  'bc', // British Columbia
  'mb', // Manitoba
  'nb', // New Brunswick
  'nl', // Newfoundland and Labrador
  'ns', // Nova Scotia
  'nt', // Northwest Territories
  'nu', // Nunavut
  'on', // Ontario
  'pe', // Prince Edward Island
  'qc', // Quebec
  'sk', // Saskatchewan
  'yt', // Yukon
]);

/** Canadian major cities — when the location names one of these WITHOUT any
 *  country/state context, treat it as Canada. Lets us resolve "Toronto",
 *  "Montreal", etc. without needing the province. */
const CA_CITY_TOKENS: readonly string[] = [
  'toronto',
  'montreal',
  'vancouver',
  'calgary',
  'ottawa',
  'edmonton',
  'winnipeg',
  'quebec city',
  'halifax',
  'victoria, bc',
];

/** Indian state / territory abbreviations used standalone. The Workday
 *  format is "IN-KA-Bengaluru" so we also handle the leading "IN-" prefix. */
const IN_STATE_TOKENS: ReadonlySet<string> = new Set([
  'an',
  'ap', // Andhra Pradesh
  'ar',
  'as',
  'br',
  'ch',
  'ct',
  'dd',
  'dl', // Delhi
  'ga',
  'gj',
  'hp',
  'hr',
  'jh',
  'jk',
  'ka', // Karnataka
  'kl',
  'la',
  'mh', // Maharashtra
  'ml',
  'mn',
  'mp',
  'mz',
  'nl',
  'od',
  'pb',
  'py',
  'rj',
  'sk',
  'tn', // Tamil Nadu
  'tg',
  'tr',
  'ts',
  'uk',
  'up',
  'wb',
]);

/** Indian major cities — when the location names one without country context,
 *  treat it as India. */
const IN_CITY_TOKENS: readonly string[] = [
  'bengaluru',
  'bangalore',
  'mumbai',
  'delhi',
  'hyderabad',
  'pune',
  'chennai',
  'kolkata',
  'gurgaon',
  'noida',
];

/** US state abbreviations. Maps to US when seen standalone. */
const US_STATE_TOKENS: ReadonlySet<string> = new Set([
  'al', 'ak', 'az', 'ar', 'ca', 'co', 'ct', 'de', 'fl', 'ga', 'hi', 'id', 'il',
  'in', 'ia', 'ks', 'ky', 'la', 'me', 'md', 'ma', 'mi', 'mn', 'ms', 'mo', 'mt',
  'ne', 'nv', 'nh', 'nj', 'nm', 'ny', 'nc', 'nd', 'oh', 'ok', 'or', 'pa', 'ri',
  'sc', 'sd', 'tn', 'tx', 'ut', 'vt', 'va', 'wa', 'wv', 'wi', 'wy', 'dc',
]);

/** Full names of US states other than Washington — evidence that a location
 *  string names somewhere else entirely ("Buckley AFB, Colorado"), no matter
 *  which WA place-names appear in it. Word-bounded matches only. */
const NON_WA_US_STATE_NAMES: readonly string[] = [
  'alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado',
  'connecticut', 'delaware', 'florida', 'georgia', 'hawaii', 'idaho',
  'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine',
  'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi',
  'missouri', 'montana', 'nebraska', 'nevada', 'new hampshire', 'new jersey',
  'new mexico', 'new york', 'north carolina', 'north dakota', 'ohio',
  'oklahoma', 'oregon', 'pennsylvania', 'rhode island', 'south carolina',
  'south dakota', 'tennessee', 'texas', 'utah', 'vermont', 'virginia',
  'west virginia', 'wisconsin', 'wyoming',
];

const NON_WA_STATE_NAME_RE = new RegExp(
  `(^|[^a-z])(${NON_WA_US_STATE_NAMES.map(escapeRegex).join('|')})([^a-z]|$)`,
);

/** "City, ST" abbreviation probe — abbreviations only count right after a
 *  comma, paren or slash, because several ('in', 'or', 'la', 'me') are common
 *  English words and a bare standalone scan would false-fire on prose. */
const NON_WA_STATE_ABBR = /[,(/]\s*([a-z]{2})(?=[^a-z]|$)/g;

/**
 * True when the location carries explicit US-state evidence that contradicts
 * Washington ("Buckley AFB, Colorado" — a real 2026-12 card bug: the WA
 * radius town "Buckley" matched the Colorado base's name). Place-name
 * matching alone can't tell the two apart; spelled-out state names and
 * comma-adjacent postal abbreviations can. "washington" itself is not
 * conflict evidence, and the word traps ('in', 'or', 'la', 'me' as English
 * words mid-sentence) don't match because abbreviations must sit directly
 * behind a comma/paren/slash.
 */
export function hasNonWaUsStateEvidence(text: string): boolean {
  const t = normalizeLocationText(text);
  if (!t) return false;
  const padded = ` ${t} `;
  if (NON_WA_STATE_NAME_RE.test(padded)) return true;
  NON_WA_STATE_ABBR.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NON_WA_STATE_ABBR.exec(padded))) {
    const ab = m[1];
    if (ab && ab !== 'wa' && US_STATE_TOKENS.has(ab)) return true;
  }
  return false;
}

/** Well-known US metro tokens we treat as US even when the country isn't
 *  spelled out. Lets us say "Seattle" → US with confidence. Use lowercase
 *  exact-match against a normalised token (so "vancouver, wa" picks US
 *  rather than colliding with Vancouver BC). */
const US_METRO_TOKENS: readonly string[] = [
  'seattle',
  'bellevue',
  'redmond',
  'kirkland',
  'spokane',
  'tacoma',
  'olympia',
  'everett',
  'bellingham',
  'renton',
  'bothell',
  'issaquah',
  'vancouver, wa',
  'san francisco',
  'san jose',
  'palo alto',
  'mountain view',
  'sunnyvale',
  'oakland',
  'los angeles',
  'san diego',
  'sacramento',
  'new york',
  'nyc',
  'brooklyn',
  'boston',
  'cambridge, ma',
  'austin',
  'dallas',
  'houston',
  'chicago',
  'denver',
  'boulder',
  'portland, or',
  'atlanta',
  'miami',
  'minneapolis',
  'phoenix',
  'arlington, va',
  'washington, dc',
  'remote (us)',
  'remote - us',
  'usa - remote',
  'us - remote',
  'us remote',
  'remote, us',
  'remote - united states',
  'remote, united states',
];

/* ─────────────────────────────────────────────────────────────────────────
 * Washington-State geography (target: on-site/hybrid within ~50 driving
 * miles of Tukwila, WA — the Seattle–Tacoma–Bellevue corridor).
 *
 * These lists feed BOTH the dashboard location filter
 * (`passesLocationFilter` in scrapers/types.ts) and the strict agent
 * eligibility bucket (`computeLocationEligibility` below), so the two
 * can never drift apart.
 *
 * They are free-text heuristics over the `location` string — deliberately
 * conservative: when a location names a WA place we can't confirm is inside
 * the radius, we route to 'unknown' rather than guessing.
 * ──────────────────────────────────────────────────────────────────────── */

/** Places within ~50 driving miles of Tukwila, WA. Lowercase substrings,
 *  matched with word boundaries. Borderline calls (Olympia/Lacey ~50mi,
 *  Bremerton via the Narrows) are included; edit this list to taste. */
const WA_RADIUS_TOKENS: readonly string[] = [
  // South King / core metro
  'tukwila', 'seattle', 'sea-tac', 'seatac', 'burien', 'des moines', 'normandy park',
  'renton', 'kent', 'covington', 'maple valley', 'black diamond',
  'bellevue', 'mercer island', 'newport hills', 'eastside',
  // Eastside / north King
  'redmond', 'kirkland', 'woodinville', 'bothell', 'kenmore', 'lake forest park',
  'shoreline', 'edmonds', 'lynnwood', 'maltby', 'clearview',
  'sammamish', 'issaquah', 'fall city', 'preston', 'snoqualmie', 'north bend',
  'carnation', 'duvall',
  // South King / Pierce
  'auburn', 'federal way', 'milton', 'edgewood',
  'fife', 'tacoma', 'lakewood', 'steilacoom', 'dupont', 'puyallup', 'sumner',
  'bonney lake', 'orting', 'buckley', 'spanaway', 'parkland', 'elk plain',
  'university place', 'fircrest', 'ruston', 'gig harbor',
  // Kitsap (ferry / Narrows commute)
  'bremerton', 'port orchard', 'southworth', 'vashon',
  'bainbridge island',
  // Snohomish county
  'everett', 'mukilteo', 'mill creek', 'snohomish', 'monroe', 'lake stevens',
  'marysville', 'arlington', 'sultan', 'gold bar', 'granite falls',
  'smokey point',
  // South sound (borderline ~50mi, heavy state-government employer base)
  'olympia', 'lacey', 'tumwater',
  // County-level tokens (Workday/NeoGov payloads often report just these)
  'king county', 'pierce county', 'south king county', 'east king county',
];

/** City names in WA_RADIUS_TOKENS that also exist in other states/countries
 *  — they only count as in-radius when the location text also carries
 *  explicit WA context ("Auburn, WA"). Unambiguous names (Seattle, Tacoma,
 *  Tukwila…) match on their own. */
const AMBIGUOUS_RADIUS_NAMES: ReadonlySet<string> = new Set([
  'arlington', // VA/TX/…
  'auburn', // AL/ME/MA/…
  'kenmore', // NY/Ohio/…
  'monroe', // LA/MI/NC/…
  'everett', // MA
  'milton', // FL/MA/GA
  'dupont', // also the company name; cheap to gate
  'des moines', // IA
  'kent', // UK/Ohio/…
  'newcastle', // UK/NB/CA
  'covington', // KY/LA/GA
  'marysville', // CA/OH/MI
  'granite falls', // MN/NC
  'fife', // Scotland
  'lakewood', // CO/NJ/OH/CA
  'edgewood', // MD/NM
  'north bend', // OR/NE
  'algona', // IA
  // 2026-12 sweep — further radius names with real out-of-state namesakes
  // (belt-and-suspenders for bare-name strings; the structural guard is
  // hasNonWaUsStateEvidence, which resolves state evidence over place names)
  'bellevue', // NE/ID/…
  'buckley', // Buckley AFB, CO — the 2026-12 card bug (town is in Pierce Co)
  'kirkland', // QC (Canada)
  'lacey', // Lacey Township, NJ
  'mill creek', // CA/UT/IN/… + generic phrase
  'parkland', // FL
  'preston', // ID/CT/UK
  'redmond', // OR
  'ruston', // LA
  'sumner', // IA/GA/MS
]);

/** Radius names so unique to Washington that they survive the state-conflict
 *  guard — "Virginia Mason Hospital, Seattle" contains the word "virginia",
 *  and we don't want hasNonWaUsStateEvidence to throw away the seattle
 *  match. Keep this list truly-unique only. */
const UNIQUE_WA_RADIUS_NAMES: ReadonlySet<string> = new Set([
  'seattle', 'tacoma', 'tukwila', 'renton', 'puyallup', 'issaquah',
  'sammamish', 'bothell', 'lynnwood', 'edmonds', 'mukilteo', 'bremerton',
  'olympia', 'tumwater',
]);

/** WA cities OUTSIDE the ~50-driving-mile Tukwila radius — on-site/hybrid
 *  roles here are rejected. Leads with the Tri-Cities (explicit target
 *  exclusion) and the other population centres east/north/far-south. */
const WA_OUT_OF_RADIUS_TOKENS: readonly string[] = [
  // Tri-Cities — explicitly excluded for on-site/hybrid
  'tri-cities', 'tri cities', 'tricities', 'richland', 'kennewick', 'pasco',
  'west richland', 'west pasco', 'finley',
  // East / central WA
  'spokane', 'spokane valley', 'liberty lake', 'cheney', 'deer park', 'colfax',
  'pullman', 'moscow', 'yakima', 'union gap', 'selah', 'sunnyside', 'toppenish',
  'grandview', 'prosser', 'ellensburg', 'cle elum', 'wenatchee', 'east wenatchee',
  'leavenworth', 'cashmere', 'chelan', 'moses lake', 'ephrata', 'omak',
  'okanogan', 'brewster', 'colville',
  // North sound
  'bellingham', 'ferndale', 'lynden', 'blaine', 'sumas', 'mount vernon',
  'burlington', 'anacortes', 'sedro-woolley', 'sedro woolley', 'stanwood',
  'camano island', 'whidbey', 'oak harbor', 'coupeville', 'langley',
  // Peninsula / coast
  'port angeles', 'sequim', 'port townsend', 'port ludlow', 'silverdale',
  'poulsbo', 'kingston', 'hoodsport', 'shelton', 'montesano', 'aberdeen',
  'hoquiam', 'westport',
  // Southwest WA (Vancouver metro is NOT within the radius despite being WA)
  'vancouver', 'camas', 'washougal', 'battle ground', 'ridgefield', 'la center',
  'woodland', 'kelso', 'longview', 'kalama', 'centralia', 'chehalis',
  // Far south / southeast
  'walla walla', 'college place', 'dayton', 'goldendale',
];

/** "Washington, DC"-style tokens — the classic false positive for WA state. */
const DC_TOKENS = /dc|d\.c\.|district of columbia/;

/** True when the location text carries explicit Washington-STATE context
 *  (the "WA" postal code or the word "washington" without DC). */
export function hasWaStateContext(text: string): boolean {
  const t = normalizeLocationText(text);
  if (!t) return false;
  const padded = ` ${t} `;
  if (DC_TOKENS.test(padded)) return false;
  return /\bwa\b/.test(padded) || /\bwashington\b/.test(padded);
}

/** Word-boundary substring test (so "Renton" doesn't match inside
 *  "Brentonville"). */
function includesToken(padded: string, token: string): boolean {
  const escaped = token.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`).test(padded);
}

/** True when the location names a place inside the ~50-driving-mile Tukwila
 *  radius. Ambiguous names (Auburn, Everett, …) require explicit WA context
 *  so we never claim "Auburn, AL" is in-target — and any radius match
 *  requires WA context when the string also carries non-WA state evidence
 *  ("Buckley AFB, Colorado" must never match the Buckley, WA town token),
 *  unless the matched name is on {@link UNIQUE_WA_RADIUS_NAMES}. */
export function isWaRadiusLocation(text: string): boolean {
  const t = normalizeLocationText(text);
  if (!t) return false;
  const padded = ` ${t} `;
  if (DC_TOKENS.test(padded)) return false;
  const waContext = hasWaStateContext(t);
  const stateConflict = hasNonWaUsStateEvidence(padded);
  for (const token of WA_RADIUS_TOKENS) {
    const tok = token.trim().toLowerCase();
    if (!tok || tok.startsWith('_')) continue; // blank / disabled entries
    if (!includesToken(padded, tok)) continue;
    if (AMBIGUOUS_RADIUS_NAMES.has(tok) && !waContext) continue;
    if (stateConflict && !waContext && !UNIQUE_WA_RADIUS_NAMES.has(tok)) continue;
    return true;
  }
  return false;
}

/** True when the location names a known WA place OUTSIDE the Tukwila radius
 *  (including the Tri-Cities). Ambiguity note: "Vancouver" alone likely means
 *  BC — treat as out-of-radius either way; "Vancouver, WA" is explicitly out.
 *
 *  Washington, DC counts too: it's the classic "washington" false positive
 *  and a confident US work-site outside the radius, so both tiers (the
 *  dashboard's passesLocationFilter and computeLocationEligibility) veto it
 *  through this one predicate — the lists stay shared, never forked. */
export function isWaOutOfRadiusLocation(text: string): boolean {
  const t = normalizeLocationText(text);
  if (!t) return false;
  const padded = ` ${t} `;
  if (DC_TOKENS.test(padded)) return true;
  for (const token of WA_OUT_OF_RADIUS_TOKENS) {
    const tok = token.trim().toLowerCase();
    if (!tok) continue;
    if (includesToken(padded, tok)) return true;
  }
  return false;
}

/** Explicit "US remote" phrasing — the strict bar a REMOTE role must meet to
 *  count as in-target (bare "Remote" stays 'unknown'). Separators include
 *  the comma ("Remote, United States" is a common aggregator format). */
const EXPLICIT_US_REMOTE =
  /((us|usa|u\.s\.|united states)[\s,-]*remote)|(remote[\s,-]*(us|usa|u\.s\.|united states|anywhere in the us))|((usa|us) only)|(remote[\s,-]*(us|united states))/i;

/** Normalise a location string for matching: lower-case, replace unicode
 *  dashes with ASCII hyphen, collapse runs of whitespace. */
function normalizeLocationText(location: string): string {
  return location
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Best-effort detection of an ISO-style country code from a free-text
 *  location string. Returns null when no confident signal is present.
 *
 *  Order of precedence:
 *    1. Explicit country keyword match ("United States", "Canada", …).
 *    2. Explicit non-US country subtokens — Canadian provinces / cities,
 *       Indian states / cities, the Workday "IN-KA-…" / "CA-…" prefixes.
 *    3. US-metro tokens and US state abbreviations (only signals US — other
 *       countries don't have a comparable abbreviation convention we can
 *       disambiguate from state codes).
 *
 *  We deliberately do NOT count "Remote" alone as a country — bare Remote
 *  with no other context is ambiguous (could be worldwide or US-only) and
 *  must route to eligibility = 'unknown' for review. Likewise "Americas",
 *  "EMEA", "APAC", "Worldwide" — not countries → null. */
export function detectCountry(location: string | null | undefined): string | null {
  if (!location) return null;
  const t = normalizeLocationText(location);
  if (!t) return null;
  const padded = ` ${t} `;

  // 1. Country name match — most reliable signal.
  for (const c of COUNTRY_KEYWORDS) {
    for (const name of c.names) {
      const re = wordBoundaryRegex(name);
      if (re.test(padded)) return c.code;
    }
  }

  // 2a. Workday-style "IN-KA-City" / "CA-BCCity" prefix → resolve immediately.
  //     The "IN-" prefix is two letters + dash; the first segment is the
  //     ISO-3166-2 country code we want.
  const workdayPrefix = t.match(/^([a-z]{2})-[a-z]{2}-/);
  if (workdayPrefix && workdayPrefix[1]) {
    const cc = workdayPrefix[1].toUpperCase();
    if (cc !== 'US') return cc; // US resolved below if applicable
  }
  // Special-case the bare "CA-" remote prefix ("Canada - Remote") that Workday
  // emits — only treat as Canada when followed by "remote" or a province.
  if (/^ca-/.test(t) || /\bca - remote\b/.test(t) || /\bcanada - remote\b/.test(t)) {
    // Already handled by COUNTRY_KEYWORDS, but keep as a safety net.
    return 'CA';
  }

  // 2b. Canadian province abbreviation as a standalone 2-letter token — covers
  //     "Vancouver, BC" / "Toronto, ON". Has to run BEFORE US state matching
  //     because NB/NL/NT/NU/PE are not US states, but ON/BC/QC/etc. don't
  //     collide with US codes anyway.
  if (hasStandaloneCode(padded, CA_PROVINCE_TOKENS)) return 'CA';

  // 2c. Canadian city token.
  for (const city of CA_CITY_TOKENS) {
    if (wordBoundaryRegex(city).test(padded)) return 'CA';
  }

  // 2d. Indian state abbreviation as a standalone 2-letter token.
  if (hasStandaloneCode(padded, IN_STATE_TOKENS)) return 'IN';

  // 2e. Indian city token.
  for (const city of IN_CITY_TOKENS) {
    if (wordBoundaryRegex(city).test(padded)) return 'IN';
  }

  // 3. US-metro token (covers the most common misclassified US remotes).
  for (const metro of US_METRO_TOKENS) {
    if (wordBoundaryRegex(metro).test(padded)) return 'US';
  }

  // 4. US-state abbreviation as a standalone 2-letter token.
  if (hasStandaloneCode(padded, US_STATE_TOKENS)) return 'US';

  return null;
}

/** Build a word-boundary regex for a (lowercase) country/city/metro name so
 *  it can't match as a substring. */
function wordBoundaryRegex(lowercasedName: string): RegExp {
  return new RegExp(`(^|[^a-z])${escapeRegex(lowercasedName)}([^a-z]|$)`);
}

/** True when the text contains any of the 2-letter codes standing alone (not
 *  inside a longer word). Used for state/province abbreviation matching. */
function hasStandaloneCode(
  padded: string,
  codes: ReadonlySet<string>,
): boolean {
  const re = /(^|[^a-z0-9])([a-z]{2})([^a-z0-9]|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(padded)) !== null) {
    const tok = m[2];
    if (tok && codes.has(tok)) return true;
  }
  return false;
}

/** Eligibility bucket an agent can route on. */
export type LocationEligibility = 'eligible' | 'ineligible' | 'unknown';

/**
 * Map a (country, rawLocation, workMode) tuple to an eligibility bucket.
 *
 * Rules:
 *   • If `country` is provided and resolves to a known ISO-2 code:
 *       - In {@link ELIGIBLE_COUNTRIES}  → continue to the geo rules below.
 *       - Otherwise                       → 'ineligible'
 *   • If we can't resolve a country at all (bare "Remote", "Worldwide",
 *     "EMEA", "APAC", or empty), route to 'unknown' for review rather than
 *     auto-marking eligible. The dashboard's passesLocationFilter() is the
 *     more permissive filter; the agent API must stay strict.
 *
 * Within the US (the single eligible country) the target is narrower than
 * "anywhere in America", so:
 *   • on-site/hybrid: 'eligible' only inside the ~50-driving-mile Tukwila
 *     radius ({@link isWaRadiusLocation}); known WA places outside the
 *     radius — including the Tri-Cities — are 'ineligible'.
 *   • remote: 'eligible' only with explicit US-remote phrasing; bare
 *     "Remote" stays 'unknown' (we can't tell whose remote it is).
 *   • bare "Washington"/"WA" with no city → 'unknown' (radius unproven).
 *   • a confident US location outside WA (state token / other metro) →
 *     'ineligible'.
 */
export function computeLocationEligibility(
  country: string | null | undefined,
  location: string | null | undefined,
  workMode?: string,
): LocationEligibility {
  const resolved = country ?? detectCountry(location);
  if (!resolved) return 'unknown';
  if (!ELIGIBLE_COUNTRIES.has(resolved)) return 'ineligible';

  const text = normalizeLocationText(location ?? '');

  // Known WA place outside the radius (Tri-Cities, Spokane, Vancouver WA…).
  // DC is never Washington State — it vetoes through the same predicate
  // (isWaOutOfRadiusLocation folds the DC tokens in) before any work-mode
  // branch can run, exactly like the dashboard's permissive filter.
  if (isWaOutOfRadiusLocation(text)) return 'ineligible';

  // A place inside the radius — in-target regardless of work mode.
  if (isWaRadiusLocation(text)) return 'eligible';

  const isRemote = workMode === 'remote' || /\bremote\b/.test(text);
  if (isRemote) {
    // Explicit US-remote phrasing is confident; bare "Remote" is not.
    return EXPLICIT_US_REMOTE.test(text) ? 'eligible' : 'unknown';
  }

  // Bare "Washington" / "WA" with no city — WA for sure, radius unknown.
  if (hasWaStateContext(text)) return 'unknown';

  // Bare "United States" / "USA" with nothing more specific — somewhere in
  // the country, could include WA → needs review, not auto-rejection.
  const withoutCountryPhrases = text
    .replace(/\b(united states( of america)?|usa|u\.s\.a\.|u\.s\.|us)\b/g, ' ')
    .replace(/[\s,;-]+/g, ' ')
    .trim();
  if (!withoutCountryPhrases) return 'unknown';

  // A specific US location outside Washington (state token, other metro).
  return 'ineligible';
}

/** Normalize a country name OR code to an ISO-2 code, using the same keyword
 *  list {@link detectCountry} consults. Useful when a source exposes a
 *  structured-but-free-text country field (e.g. Workday's JSON-LD
 *  `addressCountry` = "United States of America" / "United Kingdom") and we
 *  want to store the canonical ISO-2 code in `jobs.country` so the eligibility
 *  check (`ELIGIBLE_COUNTRIES.has(code)`) is consistent regardless of how the
 *  source spelled the country.
 *
 *  - Already-ISO-2 input ("US", "CA", "GB") passes through unchanged.
 *  - Recognized name ("United States") → its ISO-2 code ("US").
 *  - Unknown input → null (no fabrication).
 *
 *  Returned codes are upper-cased for set-membership consistency. */
export function normalizeCountryCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Pass-through for already-ISO-2 codes from the COUNTRY_KEYWORDS list.
  const upper = trimmed.toUpperCase();
  for (const c of COUNTRY_KEYWORDS) {
    if (c.code === upper) return c.code;
  }
  // Recognized name/alias.
  const code = detectCountry(trimmed);
  return code ?? null;
}

/** Escape a string for safe interpolation into a `RegExp`. */
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Inferred seniority band. Used by the agent API to rank / filter postings
 *  without an expensive description parse — pure title heuristic, fast and
 *  transparent. `null` means "no signal" (the agent treats that as
 *  unknown rather than mid). */
export type Seniority = 'intern' | 'entry' | 'mid' | 'senior' | 'staff' | 'manager' | 'director';

/** Bands the harvest EXCLUDES outright — the target is entry / early-career
 *  IT roles (0–3 comparable years). Applied at the orchestrator persist
 *  chokepoint and exposed to the agent API for the same gate. */
export const EXCLUDED_SENIORITY: ReadonlySet<Seniority> = new Set([
  'senior',
  'staff',
  'manager',
  'director',
]);

/** Best-effort seniority classification from a job title, tuned for the
 *  early-career IT-support target (help desk / service desk / desktop
 *  support / network + sysadmin / NOC / security analyst bands).
 *
 *  Heuristic over title keywords — works because ATS titles follow consistent
 *  conventions ("Help Desk Technician", "IT Support Specialist",
 *  "System Administrator", "Senior Network Engineer"). Pure function so
 *  callers can re-tag jobs without a re-fetch.
 *
 *  Order matters: we test most-specific signals first (staff > senior > mid),
 *  and "intern" wins over everything ("Engineering Manager Intern" is an
 *  internship, not management track). "Architect" is banded senior — the
 *  target excludes it. */
export function detectSeniority(title: string | null | undefined): Seniority | null {
  if (!title) return null;
  const t = title.toLowerCase();

  // Internship — strongest single-word signal, overrides everything else.
  if (/\bintern(ship)?\b/.test(t)) return 'intern';

  if (/\b(staff|principal)\b/.test(t)) {
    return 'staff';
  }
  if (/\bdirector\b|\bhead of\b|\bvp\b|\bvice president\b/.test(t)) {
    return 'director';
  }
  if (
    /\b(manager|mgr|people lead|team lead|tech lead|engineering lead|lead\b|supervisor)\b/.test(t)
  ) {
    return 'manager';
  }
  if (/\barchitect\b/.test(t)) {
    return 'senior';
  }
  // Senior band — explicit "senior/snr/sr" keywords OR the II/III/IV level
  // suffix ladder ("Support Engineer II"/"III"/"IV"). We deliberately do
  // NOT treat bare "2" / "3" as seniority (those collide with team names
  // like "Manager 2"); the roman-numeral ladder is the unambiguous signal.
  if (/\b(senior|snr|sr\.?)\b/.test(t) || /\bi{2,4}\b/.test(t)) {
    return 'senior';
  }
  if (/\b(mid|intermediate)\b/.test(t)) return 'mid';
  // Entry band — explicit early-career markers AND the IT-support role nouns
  // that are entry-typical even unqualified ("Help Desk Technician",
  // "Desktop Support Specialist", "NOC Technician").
  if (
    /\b(junior|jr\.?|entry|graduate|new grad|early career|associate|assistant|apprentice|trainee|tier[- ]?[1i]\b|tier[- ]?1|help desk|service desk|desktop support|it support|technical support|support technician|technician)\b/.test(
      t,
    )
  ) {
    return 'entry';
  }
  // Default sane buckets for qualified-but-unlevelled titles. Analyst /
  // specialist / administrator are the core early-career IT bands in this
  // target ("Cybersecurity Analyst", "System Administrator") → entry.
  if (/\b(analyst|specialist|administrator|coordinator|operator|support)\b/.test(t)) {
    return 'entry';
  }
  if (/(engineer|developer|scientist|designer|programmer)/.test(t)) {
    return 'mid';
  }
  return null;
}
