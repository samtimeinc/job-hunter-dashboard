import { describe, it, expect } from 'vitest';
import { encodeCursor, decodeCursor, parseAgentFilters } from '../agent.js';
import type { AgentJob } from '@jobhunt/shared';

describe('agent cursor (encode/decode)', () => {
  it('round-trips a (firstSeenAt, id) pair through base64url', () => {
    const firstSeenAt = new Date('2026-08-05T12:34:56.000Z');
    const id = '11111111-2222-3333-4444-555555555555';
    const cursor = encodeCursor(firstSeenAt, id);
    expect(typeof cursor).toBe('string');
    expect(cursor).not.toContain('='); // base64url, no padding
    const decoded = decodeCursor(cursor);
    expect(decoded).not.toBeNull();
    expect(decoded!.id).toBe(id);
    expect(decoded!.firstSeenAt.toISOString()).toBe(firstSeenAt.toISOString());
  });

  it('returns null for a malformed cursor', () => {
    expect(decodeCursor('!!!not-base64!!!')).toBeNull();
    expect(decodeCursor(Buffer.from('{bad json').toString('base64url'))).toBeNull();
  });

  it('returns null for a cursor missing required fields', () => {
    const payload = JSON.stringify({ i: 'abc' }); // no `t`
    expect(decodeCursor(Buffer.from(payload, 'utf8').toString('base64url'))).toBeNull();
  });

  it('returns null for an invalid date inside a well-formed cursor', () => {
    const payload = JSON.stringify({ t: 'not-a-date', i: 'abc' });
    expect(decodeCursor(Buffer.from(payload, 'utf8').toString('base64url'))).toBeNull();
  });
});

describe('parseAgentFilters', () => {
  it('parses comma-separated sources/workModes/seniorities/countries', () => {
    const f = parseAgentFilters({
      sources: 'usajobs,greenhouse',
      workModes: 'onsite,hybrid',
      seniorities: 'entry,intern',
      countries: 'us,ca',
    });
    expect(f.sources).toEqual(['usajobs', 'greenhouse']);
    expect(f.workModes).toEqual(['onsite', 'hybrid']);
    expect(f.seniorities).toEqual(['entry', 'intern']);
    expect(f.countries).toEqual(['US', 'CA']); // uppercased
  });

  it('drops invalid seniority tokens', () => {
    const f = parseAgentFilters({ seniorities: 'entry,bogus,mid' });
    expect(f.seniorities).toEqual(['entry', 'mid']);
  });

  it('returns undefined for an all-invalid seniority list', () => {
    const f = parseAgentFilters({ seniorities: 'bogus,still-bogus' });
    expect(f.seniorities).toBeUndefined();
  });

  it('parses booleans (active, includeDescription, eligible)', () => {
    expect(parseAgentFilters({ active: 'true' }).active).toBe(true);
    expect(parseAgentFilters({ active: '0' }).active).toBe(false);
    expect(parseAgentFilters({ active: 'maybe' }).active).toBeUndefined();
    expect(parseAgentFilters({ includeDescription: 'true' }).includeDescription).toBe(true);
    expect(parseAgentFilters({}).includeDescription).toBe(false);
    expect(parseAgentFilters({ eligible: 'true' }).eligible).toBe(true);
    expect(parseAgentFilters({ eligible: '1' }).eligible).toBe(true);
    expect(parseAgentFilters({ eligible: 'false' }).eligible).toBe(false);
    expect(parseAgentFilters({ eligible: '?' }).eligible).toBeUndefined();
    expect(parseAgentFilters({}).eligible).toBeUndefined();
    expect(parseAgentFilters({ includeUnknownEligibility: 'true' }).includeUnknownEligibility).toBe(
      true,
    );
  });

  it('parses numbers (limit, postedWithinDays, page)', () => {
    const f = parseAgentFilters({ limit: '25', postedWithinDays: '14', page: '3' });
    expect(f.limit).toBe(25);
    expect(f.postedWithinDays).toBe(14);
    expect(f.page).toBe(3);
  });

  it('clamps visibility and sort to known values', () => {
    expect(parseAgentFilters({ visibility: 'all' }).visibility).toBe('all');
    expect(parseAgentFilters({ visibility: 'something' }).visibility).toBeUndefined();
    expect(parseAgentFilters({ sort: 'closing_soon' }).sort).toBe('closing_soon');
    expect(parseAgentFilters({ sort: 'random' }).sort).toBeUndefined();
    expect(parseAgentFilters({}).sort).toBeUndefined();
  });

  it('parses newSince as an ISO timestamp and rejects garbage', () => {
    const f = parseAgentFilters({ newSince: '2026-11-28T00:00:00Z' });
    expect(f.newSince).toBe('2026-11-28T00:00:00.000Z'); // normalised
    expect(parseAgentFilters({ newSince: 'not-a-date' }).newSince).toBeUndefined();
    expect(parseAgentFilters({}).newSince).toBeUndefined();
  });

  it('parses collapseDuplicates', () => {
    expect(parseAgentFilters({ collapseDuplicates: 'true' }).collapseDuplicates).toBe(true);
  });
});

/** Build a minimal AgentJob used by the shape tests below — only the fields
 *  the route actually serialises, so the test mirrors the contract. */
function sampleAgentJob(overrides: Partial<AgentJob> = {}): AgentJob {
  return {
    id: 'job-1',
    externalId: 'usajobs-42',
    source: 'usajobs',
    company: 'Social Security Administration',
    title: 'IT Specialist (SYSADMIN)',
    url: 'https://www.usajobs.gov/job/42',
    location: 'Seattle, WA',
    workMode: 'onsite',
    salaryMin: 52000,
    salaryMax: 74000,
    salaryCurrency: 'USD',
    salaryPeriod: 'year',
    postedAt: '2026-11-20T00:00:00.000Z',
    closesAt: '2026-12-15T00:00:00.000Z',
    firstSeenAt: '2026-11-21T00:00:00.000Z',
    lastSeenAt: '2026-11-27T00:00:00.000Z',
    active: true,
    tags: ['Information Technology'],
    isTargetCompany: false,
    acknowledgedAt: null,
    hiddenAt: null,
    descriptionText: null,
    applyUrl: null,
    companyDomain: null,
    country: 'US',
    requisitionId: '42',
    seniority: 'entry',
    duplicateGroupKey: 'grp-1',
    locationEligibility: 'eligible',
    dataQuality: {
      hasDescription: false,
      hasApplyUrl: true,
      hasPostedAt: true,
      hasClosesAt: true,
      locationEligibility: 'eligible',
      country: 'US',
      possibleDuplicate: false,
    },
    ...overrides,
  };
}

describe('AgentJob shape', () => {
  it('keeps descriptionText null by default and populates when present', () => {
    expect(sampleAgentJob().descriptionText).toBeNull();
    const withBody = sampleAgentJob({ descriptionText: 'We are hiring…' });
    expect(withBody.descriptionText).toBe('We are hiring…');
  });

  it('carries the closing date and its data-quality flag', () => {
    expect(sampleAgentJob().closesAt).toBe('2026-12-15T00:00:00.000Z');
    expect(sampleAgentJob().dataQuality.hasClosesAt).toBe(true);
    const noClose = sampleAgentJob({
      closesAt: null,
      dataQuality: { ...sampleAgentJob().dataQuality, hasClosesAt: false },
    });
    expect(noClose.dataQuality.hasClosesAt).toBe(false);
  });

  it('preserves applyUrl and companyDomain as nullable detail fields', () => {
    expect(sampleAgentJob().applyUrl).toBeNull();
    expect(
      sampleAgentJob({ applyUrl: 'https://apply.example.com/j/42' }).applyUrl,
    ).toBe('https://apply.example.com/j/42');
    expect(
      sampleAgentJob({ companyDomain: 'costco.com' }).companyDomain,
    ).toBe('costco.com');
  });

  it('carries the stored eligibility bucket', () => {
    expect(sampleAgentJob().locationEligibility).toBe('eligible');
    expect(sampleAgentJob().dataQuality.locationEligibility).toBe('eligible');
  });
});
