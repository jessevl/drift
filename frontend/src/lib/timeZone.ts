/**
 * @file timeZone.ts
 * @description Time zones: the browser's zone (the "Automatic" choice and the `X-Drift-TZ` header of the Memories calls) and the list of zones to choose from, filtered by a search text.
 * Used by: memoriesApi, the Account settings (TimeZoneSection).
 */

/** The request header that tells the server which zone "today" is in when the person has not chosen one. */
export const TZ_HEADER = 'X-Drift-TZ';

/** The browser's IANA zone name, or '' when it cannot say. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

/** Every zone the browser knows (UTC first), or a short list when it cannot enumerate them. */
export function allTimeZones(): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  let zones: string[];
  try {
    zones = supported ? supported('timeZone') : [];
  } catch {
    zones = [];
  }
  if (zones.length === 0) {
    zones = ['Africa/Cairo', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/Lisbon', 'Europe/London'];
  }
  return ['UTC', ...zones.filter((zone) => zone !== 'UTC')];
}

/** The zones whose name contains every word of the query ("new york" finds America/New_York); all of them for an empty query. */
export function filterTimeZones(zones: readonly string[], query: string): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...zones];
  return zones.filter((zone) => {
    const name = zone.toLowerCase().replace(/_/g, ' ');
    return words.every((word) => name.includes(word));
  });
}
