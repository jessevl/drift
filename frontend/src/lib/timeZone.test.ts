/**
 * @file timeZone.test.ts
 * @description Tests the zone search and the browser zone lookup.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { allTimeZones, browserTimeZone, filterTimeZones } from './timeZone';

describe('time zones', () => {
  const zones = ['UTC', 'America/New_York', 'Asia/Tokyo', 'Europe/Lisbon'];

  it('finds zones by words of their names, underscores read as spaces', () => {
    expect(filterTimeZones(zones, 'new york')).toEqual(['America/New_York']);
    expect(filterTimeZones(zones, 'asia tok')).toEqual(['Asia/Tokyo']);
    expect(filterTimeZones(zones, '  ')).toEqual(zones);
    expect(filterTimeZones(zones, 'mars')).toEqual([]);
  });

  it('lists UTC first and the browser knows its own zone', () => {
    expect(allTimeZones()[0]).toBe('UTC');
    expect(allTimeZones().filter((zone) => zone === 'UTC')).toHaveLength(1);
    expect(typeof browserTimeZone()).toBe('string');
  });
});
