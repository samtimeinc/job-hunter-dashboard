import { describe, expect, it } from 'vitest';
import { adzunaGeoQuery } from '../adzuna.js';

describe('adzunaGeoQuery', () => {
  it('maps WA-state tokens to an unambiguous Seattle radius, not DC', () => {
    // Adzuna geocodes "Washington" to Washington, DC — the settings token
    // must become an explicit Seattle + 80 km query instead (the tank's
    // ~50-driving-mile Tukwila radius).
    expect(adzunaGeoQuery('Washington')).toEqual({ where: 'Seattle', distance: '80' });
    expect(adzunaGeoQuery('WA')).toEqual({ where: 'Seattle', distance: '80' });
    expect(adzunaGeoQuery(' Washington ')).toEqual({ where: 'Seattle', distance: '80' });
    expect(adzunaGeoQuery('Washington State')).toEqual({ where: 'Seattle', distance: '80' });
  });

  it('passes other tokens through — the location filter is the gate', () => {
    expect(adzunaGeoQuery('Tacoma')).toEqual({ where: 'Tacoma' });
    expect(adzunaGeoQuery('')).toEqual({ where: '' });
    // An explicit DC token is operator's choice; the filter rejects its rows.
    expect(adzunaGeoQuery('Washington, DC')).toEqual({ where: 'Washington, DC' });
  });
});
