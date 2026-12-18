import { describe, it, expect } from 'vitest';
import {
  detectCountry,
  detectSeniority,
  computeLocationEligibility,
  isWaRadiusLocation,
  isWaOutOfRadiusLocation,
  hasWaStateContext,
  hasNonWaUsStateEvidence,
  EXCLUDED_SENIORITY,
  ELIGIBLE_COUNTRIES,
} from '../eligibility.js';
import { passesLocationFilter, type RawJob } from '../types.js';

describe('detectCountry', () => {
  it.each([
    ['Seattle, WA', 'US'],
    ['Seattle, Washington, United States', 'US'],
    ['New York, NY, USA', 'US'],
    ['San Francisco, CA, United States', 'US'],
    ['Austin, TX', 'US'],
    ['USA - Remote', 'US'],
    ['Remote - United States', 'US'],
    // Canada — must NOT match the US-DC alias or any US state.
    ['Toronto, ON, Canada', 'CA'],
    ['Vancouver, BC', 'CA'],
    ['Canada - Remote', 'CA'],
    ['Montreal, Quebec', 'CA'],
    // UK / other
    ['London, United Kingdom', 'GB'],
    ['London, UK', 'GB'],
    // India
    ['Bengaluru, KA, India', 'IN'],
    ['IN-KA-Bengaluru', 'IN'],
  ])('resolves %s → %s', (input, expected) => {
    expect(detectCountry(input)).toBe(expected);
  });

  it('returns null when no country signal is present', () => {
    expect(detectCountry('Remote')).toBeNull();
    expect(detectCountry('Remote - Worldwide')).toBeNull();
    expect(detectCountry('')).toBeNull();
    expect(detectCountry(null)).toBeNull();
  });

  it('returns null for a region that is not a country ("Americas", "EMEA", "APAC")', () => {
    expect(detectCountry('Americas Only')).toBeNull();
    expect(detectCountry('EMEA')).toBeNull();
    expect(detectCountry('APAC - Remote')).toBeNull();
  });
});

describe('computeLocationEligibility', () => {
  it('marks US country codes as eligible', () => {
    expect(computeLocationEligibility('US', 'Seattle, WA', 'onsite')).toBe('eligible');
    expect(computeLocationEligibility('US', 'USA - Remote', 'remote')).toBe('eligible');
  });

  it('marks Canada as ineligible by default (the bug surface area)', () => {
    expect(computeLocationEligibility('CA', 'Canada - Remote', 'remote')).toBe('ineligible');
    expect(computeLocationEligibility('CA', 'Toronto, ON', 'onsite')).toBe('ineligible');
  });

  it('marks India as ineligible', () => {
    expect(computeLocationEligibility('IN', 'Bengaluru', 'onsite')).toBe('ineligible');
  });

  it('flags ambiguous remote-without-country as unknown (review-needed, not auto-eligible)', () => {
    // The whole point of the new field: bare 'Remote' is NOT eligible-by-default.
    expect(computeLocationEligibility(null, 'Remote', 'remote')).toBe('unknown');
    expect(computeLocationEligibility(null, 'Remote - Worldwide', 'remote')).toBe('unknown');
    expect(computeLocationEligibility(null, null, 'remote')).toBe('unknown');
  });

  it('derives eligibility from location string when country is null but location mentions US', () => {
    expect(computeLocationEligibility(null, 'Remote, United States', 'remote')).toBe('eligible');
    expect(computeLocationEligibility(null, 'Seattle, WA', 'onsite')).toBe('eligible');
    // Canada mentioned in location but no country code — detected as ineligible.
    expect(computeLocationEligibility(null, 'Remote, Canada', 'remote')).toBe('ineligible');
  });

  it('exposes ELIGIBLE_COUNTRIES including US', () => {
    expect(ELIGIBLE_COUNTRIES.has('US')).toBe(true);
    expect(ELIGIBLE_COUNTRIES.has('CA')).toBe(false);
  });

  // ── 2026-11 retarget: WA-state / Tukwila-radius rules ──
  it('keeps in-radius WA on-site roles eligible', () => {
    expect(computeLocationEligibility('US', 'Tukwila, WA', 'onsite')).toBe('eligible');
    expect(computeLocationEligibility('US', 'Bellevue, WA', 'hybrid')).toBe('eligible');
    expect(computeLocationEligibility('US', 'Olympia, WA', 'onsite')).toBe('eligible');
    expect(computeLocationEligibility(null, 'Renton, Washington, United States', 'onsite')).toBe(
      'eligible',
    );
  });

  it('rejects out-of-radius WA cities including the Tri-Cities', () => {
    expect(computeLocationEligibility('US', 'Richland, WA', 'onsite')).toBe('ineligible');
    expect(computeLocationEligibility('US', 'Kennewick, Washington', 'hybrid')).toBe('ineligible');
    expect(computeLocationEligibility('US', 'Spokane, WA', 'onsite')).toBe('ineligible');
    expect(computeLocationEligibility('US', 'Vancouver, WA', 'onsite')).toBe('ineligible');
    expect(computeLocationEligibility('US', 'Bellingham, WA', 'onsite')).toBe('ineligible');
  });

  it('treats bare Washington/WA state (no city) as unknown for on-site roles', () => {
    expect(computeLocationEligibility('US', 'Washington, United States', 'onsite')).toBe('unknown');
    expect(computeLocationEligibility(null, 'WA', 'hybrid')).toBe('unknown');
  });

  it('never mistakes Washington DC for Washington State', () => {
    expect(computeLocationEligibility('US', 'Washington, DC', 'onsite')).toBe('ineligible');
    // DC-region remote — a specific non-WA US location → ineligible.
    expect(computeLocationEligibility('US', 'Washington DC - Remote', 'remote')).toBe('ineligible');
  });

  it('rejects specific US locations outside Washington', () => {
    expect(computeLocationEligibility('US', 'Portland, OR', 'onsite')).toBe('ineligible');
    expect(computeLocationEligibility('US', 'Austin, TX', 'onsite')).toBe('ineligible');
    expect(computeLocationEligibility('US', 'Denver, Colorado', 'hybrid')).toBe('ineligible');
    // The 2026-12 card bug: radius town name + spelled-out state.
    expect(computeLocationEligibility('US', 'Buckley AFB, Colorado', 'onsite')).toBe('ineligible');
    expect(computeLocationEligibility('US', 'Buckley AFB, Colorado', 'unknown')).toBe('ineligible');
  });

  it('requires explicit US-remote phrasing for remote eligibility', () => {
    expect(computeLocationEligibility(null, 'Remote', 'remote')).toBe('unknown');
    expect(computeLocationEligibility(null, 'Remote - United States', 'remote')).toBe('eligible');
    expect(computeLocationEligibility(null, 'Remote, United States', 'remote')).toBe('eligible');
    expect(computeLocationEligibility(null, 'USA - Remote', 'remote')).toBe('eligible');
    expect(computeLocationEligibility(null, 'USA Only', 'remote')).toBe('eligible');
    expect(computeLocationEligibility(null, 'Anywhere in the US', 'remote')).toBe('unknown');
  });
});

describe('WA radius helpers', () => {
  it('isWaRadiusLocation matches in-radius places', () => {
    expect(isWaRadiusLocation('Seattle, WA')).toBe(true);
    expect(isWaRadiusLocation('Tacoma, Washington')).toBe(true);
    expect(isWaRadiusLocation('Tukwila')).toBe(true);
    expect(isWaRadiusLocation('King County, WA')).toBe(true);
    // Bare "Redmond" is ambiguous since the 2026-12 sweep (Redmond, OR).
    expect(isWaRadiusLocation('Redmond, WA')).toBe(true);
    expect(isWaRadiusLocation('Redmond')).toBe(false);
  });

  it('isWaRadiusLocation gates ambiguous city names behind WA context', () => {
    expect(isWaRadiusLocation('Auburn, WA')).toBe(true); // Auburn WA
    expect(isWaRadiusLocation('Auburn, AL')).toBe(false); // Auburn Alabama
    expect(isWaRadiusLocation('Auburn')).toBe(false); // no WA context
    expect(isWaRadiusLocation('Arlington, WA')).toBe(true);
    expect(isWaRadiusLocation('Arlington, VA')).toBe(false);
    expect(isWaRadiusLocation('Everett, WA')).toBe(true);
    expect(isWaRadiusLocation('Everett, MA')).toBe(false);
    expect(isWaRadiusLocation('Des Moines, WA')).toBe(true);
    expect(isWaRadiusLocation('Des Moines, IA')).toBe(false);
    // 2026-12 sweep: further namesake collisions.
    expect(isWaRadiusLocation('Bellevue, WA')).toBe(true);
    expect(isWaRadiusLocation('Bellevue, NE')).toBe(false);
    expect(isWaRadiusLocation('Kirkland, WA')).toBe(true);
    expect(isWaRadiusLocation('Kirkland')).toBe(false); // Kirkland, QC
  });

  it('isWaRadiusLocation resolves state evidence over place names (Buckley AFB fix)', () => {
    // "Buckley AFB, Colorado" matched the Buckley, WA town token and shipped
    // to the dashboard as eligible. Explicit state evidence must win.
    expect(isWaRadiusLocation('Buckley AFB, Colorado')).toBe(false);
    expect(isWaRadiusLocation('Buckley, WA')).toBe(true);
    expect(isWaRadiusLocation('Leavenworth, KS')).toBe(false);
    // Employer names can carry state words next to a unique WA city — the
    // unique-name carve-out keeps those matches.
    expect(isWaRadiusLocation('Virginia Mason Hospital, Seattle')).toBe(true);
  });

  it('hasNonWaUsStateEvidence ignores English-word abbreviation traps', () => {
    expect(hasNonWaUsStateEvidence('Buckley AFB, Colorado')).toBe(true);
    expect(hasNonWaUsStateEvidence('Springfield, IL')).toBe(true);
    expect(hasNonWaUsStateEvidence('Portland, OR')).toBe(true);
    // 'in' / 'or' / 'me' as English words mid-prose don't count.
    expect(hasNonWaUsStateEvidence('Help desk in the office')).toBe(false);
    expect(hasNonWaUsStateEvidence('work here or there')).toBe(false);
    expect(hasNonWaUsStateEvidence('Seattle, WA')).toBe(false);
  });

  it('isWaOutOfRadiusLocation catches the Tri-Cities and other WA cities', () => {
    expect(isWaOutOfRadiusLocation('Richland, WA')).toBe(true);
    expect(isWaOutOfRadiusLocation('Kennewick, WA')).toBe(true);
    expect(isWaOutOfRadiusLocation('Pasco, WA')).toBe(true);
    expect(isWaOutOfRadiusLocation('Tri-Cities, Washington')).toBe(true);
    expect(isWaOutOfRadiusLocation('Spokane Valley, WA')).toBe(true);
    expect(isWaOutOfRadiusLocation('Vancouver, WA')).toBe(true);
    expect(isWaOutOfRadiusLocation('Yakima, WA')).toBe(true);
    expect(isWaOutOfRadiusLocation('Seattle, WA')).toBe(false);
    // DC rides along in the same shared predicate (classic "washington"
    // false positive; Adzuna spells it "Washington, D.C., US").
    expect(isWaOutOfRadiusLocation('Washington, DC')).toBe(true);
    expect(isWaOutOfRadiusLocation('Washington, D.C., US')).toBe(true);
    expect(isWaOutOfRadiusLocation('District of Columbia')).toBe(true);
  });

  it('hasWaStateContext detects WA/Washington but not DC', () => {
    expect(hasWaStateContext('Bellevue, WA')).toBe(true);
    expect(hasWaStateContext('Washington State')).toBe(true);
    expect(hasWaStateContext('Washington, DC')).toBe(false);
    expect(hasWaStateContext('Portland, OR')).toBe(false);
  });
});

describe('passesLocationFilter (2026-11 WA semantics)', () => {
  const makeJob = (location: string | null, workMode: RawJob['workMode'] = 'unknown'): RawJob => ({
    source: 'adzuna',
    externalId: 'x',
    company: 'C',
    title: 'T',
    url: 'https://example.com',
    location,
    workMode,
  });

  it('accepts on-site roles inside the Tukwila radius', () => {
    expect(passesLocationFilter(makeJob('Seattle, WA'), ['Washington', 'Remote'])).toBe(true);
    expect(passesLocationFilter(makeJob('Tacoma, WA', 'onsite'), ['Washington'])).toBe(true);
  });

  it('rejects out-of-radius WA on-site roles (Tri-Cities explicitly)', () => {
    expect(passesLocationFilter(makeJob('Richland, WA'), ['Washington', 'Remote'])).toBe(false);
    expect(passesLocationFilter(makeJob('Spokane, WA', 'onsite'), ['Washington'])).toBe(false);
    expect(passesLocationFilter(makeJob('Bellingham, WA'), ['Washington'])).toBe(false);
  });

  it('rejects bare Washington state and non-WA locations for on-site roles', () => {
    expect(passesLocationFilter(makeJob('Washington, United States'), ['Washington'])).toBe(false);
    expect(passesLocationFilter(makeJob('Portland, OR'), ['Washington'])).toBe(false);
    expect(passesLocationFilter(makeJob('New York, NY'), ['Washington'])).toBe(false);
    expect(passesLocationFilter(makeJob('Washington, DC'), ['Washington'])).toBe(false);
    // 2026-12: the exact live card bug — "Buckley AFB, Colorado" used to pass
    // as radius geography via the Buckley, WA town token.
    expect(passesLocationFilter(makeJob('Buckley AFB, Colorado'), ['Washington', 'Remote'])).toBe(
      false,
    );
  });

  it('a flag-only remote claim cannot override out-of-radius geography', () => {
    // 2026-12 live repro: Adzuna's `where=Washington` geocoded to the DC
    // metro, and remote flags derived from description text let on-site DC
    // help-desk rows through into the tank. Geography must win over a flag.
    expect(
      passesLocationFilter(makeJob('Washington, D.C., US', 'remote'), ['Washington', 'Remote']),
    ).toBe(false);
    expect(
      passesLocationFilter(makeJob('Washington, DC', 'remote'), ['Washington', 'Remote']),
    ).toBe(false);
    expect(
      passesLocationFilter(makeJob('Spokane, WA', 'remote'), ['Washington', 'Remote']),
    ).toBe(false);
    // US-remote with no confident out-of-radius geography still passes.
    expect(
      passesLocationFilter(makeJob('New York, NY', 'remote'), ['Washington', 'Remote']),
    ).toBe(true);
  });

  it('a location that itself says remote keeps the bypass (HQ label, not work site)', () => {
    expect(passesLocationFilter(makeJob('Remote — Washington, DC'), ['Washington', 'Remote'])).toBe(
      true,
    );
    expect(
      passesLocationFilter(makeJob('Remote - Washington, DC', 'remote'), ['Washington', 'Remote']),
    ).toBe(true);
  });

  it('rejects non-US remotes but keeps explicit-US and bare remotes', () => {
    expect(passesLocationFilter(makeJob('Remote, Canada', 'remote'), ['Washington', 'Remote'])).toBe(
      false,
    );
    expect(passesLocationFilter(makeJob('Remote - United States', 'remote'), ['Washington', 'Remote'])).toBe(
      true,
    );
    expect(passesLocationFilter(makeJob('Remote', 'remote'), ['Washington', 'Remote'])).toBe(true);
  });

  it('prefers the row country over location text for remote rejection', () => {
    expect(
      passesLocationFilter(
        { ...makeJob('Remote', 'remote'), country: 'CA' },
        ['Washington', 'Remote'],
      ),
    ).toBe(false);
  });

  it('accepts everything when the allowed list is empty', () => {
    expect(passesLocationFilter(makeJob('Berlin, Germany'), [])).toBe(true);
  });
});

describe('detectSeniority', () => {
  it.each([
    // Legacy band ladder still holds…
    ['Senior Software Engineer', 'senior'],
    ['Staff Software Engineer', 'staff'],
    ['Principal Engineer', 'staff'],
    ['Engineering Manager', 'manager'],
    ['Director of Engineering', 'director'],
    ['Junior Developer', 'entry'],
    ['Software Engineer Intern', 'intern'],
    ['Internship - Engineering', 'intern'],
    ['Software Engineer II', 'senior'], // II = senior band per ATS convention
    ['Software Engineer', 'mid'], // no level → default sane bucket for IC
    // …retarget: IT-support bands (2026-11).
    ['Help Desk Technician', 'entry'],
    ['Service Desk Analyst', 'entry'],
    ['IT Support Specialist', 'entry'],
    ['Desktop Support Technician', 'entry'],
    ['Network Technician', 'entry'],
    ['NOC Technician', 'entry'],
    ['Cybersecurity Analyst', 'entry'],
    ['System Administrator', 'entry'],
    ['IT Support Engineer II', 'senior'], // roman-numeral ladder still wins
    ['Senior Cybersecurity Analyst', 'senior'],
    ['Lead IT Support Technician', 'manager'],
    ['IT Infrastructure Architect', 'senior'],
    ['Head of IT Operations', 'director'],
    ['Tier 1 Help Desk', 'entry'],
  ])('classifies %s → %s', (title, expected) => {
    expect(detectSeniority(title)).toBe(expected);
  });

  it('buckets unlevelled IT-adjacent titles into entry by default', () => {
    expect(detectSeniority('Operations Coordinator')).toBe('entry');
  });

  it('returns null for titles with no level signal at all', () => {
    expect(detectSeniority('Server')).toBeNull();
    expect(detectSeniority('Barista')).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(detectSeniority('')).toBeNull();
    expect(detectSeniority(null)).toBeNull();
  });

  it('exposes the excluded seniority bands for the harvest gate', () => {
    expect(EXCLUDED_SENIORITY.has('senior')).toBe(true);
    expect(EXCLUDED_SENIORITY.has('staff')).toBe(true);
    expect(EXCLUDED_SENIORITY.has('manager')).toBe(true);
    expect(EXCLUDED_SENIORITY.has('director')).toBe(true);
    expect(EXCLUDED_SENIORITY.has('entry')).toBe(false);
    expect(EXCLUDED_SENIORITY.has('intern')).toBe(false);
    expect(EXCLUDED_SENIORITY.has('mid')).toBe(false);
  });
});
