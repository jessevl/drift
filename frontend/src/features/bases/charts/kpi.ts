/**
 * @file kpi.ts
 * @description The pure parts of a dashboard's number tile: the delta against the previous period as words ("+4.3%", "−12%", "no previous value"), the sparkline path through the last periods' values, and the trend a tile draws from the groups the server answered. Pure, so each is unit-tested.
 * Used by: the chart panel (number charts), the data hook.
 */
import { compareChange } from './chartSpec';

export interface Delta {
  text: string;
  direction: 'up' | 'down' | 'same';
}

/** "+4.3%" for a rise, "−12%" (a real minus sign) for a fall, "0%" for no change; "no previous value" when the period before was zero. */
export function deltaOf(current: number, previous: number): Delta {
  const change = compareChange(current, previous);
  if (change.percent === null) return { text: change.direction === 'same' ? '0%' : 'no previous value', direction: change.direction };
  const rounded = Math.round(Math.abs(change.percent) * 10) / 10;
  const sign = change.direction === 'up' ? '+' : change.direction === 'down' ? '−' : '';
  return { text: `${sign}${rounded}%`, direction: change.direction };
}

/**
 * The SVG path of a sparkline through `values` in a box: the first value at the left edge, the last at the right, the highest value at the top. A flat series is a line across the middle; fewer than two values draw nothing.
 */
export function sparkPath(values: readonly number[], width: number, height: number, pad = 2): string {
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const step = (width - 2 * pad) / (values.length - 1);
  const y = (v: number) => (span === 0 ? height / 2 : height - pad - ((v - min) / span) * (height - 2 * pad));
  return values.map((v, i) => `${i === 0 ? 'M' : 'L'}${round(pad + i * step)},${round(y(v))}`).join(' ');
}

const round = (n: number): number => Math.round(n * 100) / 100;

/** The values of the last `count` periods of an aggregate answer grouped by a date bucket (keys ascend), as numbers. */
export function trendValues(groups: readonly { values: readonly (number | null)[] }[], count = 8): number[] {
  return groups.slice(-count).map((g) => g.values[0] ?? 0);
}
