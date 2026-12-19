/**
 * @file format.ts
 * @description Human-readable values for listings and hints: sizes ("1.9 GB"), dates relative to now ("2 hours ago"), and counts of items.
 * Used by: the Drive pane, the stage hints, the children views.
 */
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${UNITS[exponent]}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** PocketBase writes `2026-01-01 00:00:00.000Z`; JavaScript parses the `T` form everywhere. */
export function parseTime(value: string): number {
  return Date.parse(value.includes('T') ? value : value.replace(' ', 'T'));
}

/**
 * A time relative to now: "just now", "5 minutes ago", "yesterday", "3 days ago"; older than a month it is the date.
 * `now` is a parameter so tests can fix the clock.
 */
export function relativeTime(value: string, now: number = Date.now()): string {
  const time = parseTime(value);
  if (Number.isNaN(time)) return '';
  const age = now - time;
  if (age < MINUTE) return 'just now';
  if (age < HOUR) return relative.format(-Math.floor(age / MINUTE), 'minute');
  if (age < DAY) return relative.format(-Math.floor(age / HOUR), 'hour');
  if (age < 30 * DAY) return relative.format(-Math.floor(age / DAY), 'day');
  return new Date(time).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** "3 items" or "1 item". */
export function countLabel(count: number, one = 'item', many = 'items'): string {
  return `${count} ${count === 1 ? one : many}`;
}
