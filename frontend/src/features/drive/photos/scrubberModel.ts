/**
 * @file scrubberModel.ts
 * @description The date scrubber's geometry as pure functions: year segments weighted by how many photos each holds (with a minimum so a one-photo year stays clickable), a tick per month, and the two-way mapping between a pointer position along the track and a month. Also the keyboard steps (a month, a year) the slider semantics need.
 * Used by: DateScrubber, PhotosView.
 */
import type { MediaMonth } from "@/api/mediaApi";

/** The smallest share of the track a year gets. */
export const MIN_YEAR_SHARE = 0.05;
/** The top part of a year's segment is left to its label; the month ticks sit in the rest. */
const LABEL_SHARE = 0.2;

export interface ScrubberMonth {
  /** `2026-10`. */
  month: string;
  count: number;
  /** Where the tick sits along the track, 0 (newest end) to 1. */
  position: number;
}

export interface ScrubberYear {
  year: string;
  /** The year's share of the track; all years add up to 1. */
  weight: number;
  /** Where the segment starts along the track, 0 to 1. */
  start: number;
  months: ScrubberMonth[];
}

export interface ScrubberModel {
  years: ScrubberYear[];
  /** Every month, newest first. */
  months: ScrubberMonth[];
}

/** Builds the model from a summary (newest first). Months without photos are not in a summary, so they get no tick. */
export function buildScrubber(
  summary: readonly Pick<MediaMonth, "month" | "count">[],
): ScrubberModel {
  const byYear: { year: string; items: { month: string; count: number }[] }[] =
    [];
  for (const m of summary) {
    const year = m.month.slice(0, 4);
    const last = byYear[byYear.length - 1];
    if (last && last.year === year) last.items.push(m);
    else byYear.push({ year, items: [m] });
  }
  const total = summary.reduce((sum, m) => sum + m.count, 0);
  if (byYear.length === 0 || total === 0) return { years: [], months: [] };

  // Proportional shares, with the minimum taken from the largest years so the shares still add up to 1.
  const raw = byYear.map(
    (y) => y.items.reduce((sum, m) => sum + m.count, 0) / total,
  );
  const small = raw.filter((share) => share < MIN_YEAR_SHARE).length;
  const spare =
    small * MIN_YEAR_SHARE -
    raw.filter((share) => share < MIN_YEAR_SHARE).reduce((a, b) => a + b, 0);
  const bigTotal = raw
    .filter((share) => share >= MIN_YEAR_SHARE)
    .reduce((a, b) => a + b, 0);
  const shares = raw.map((share) =>
    share < MIN_YEAR_SHARE
      ? MIN_YEAR_SHARE
      : bigTotal > 0
        ? share - (share / bigTotal) * spare
        : share,
  );
  const sum = shares.reduce((a, b) => a + b, 0);

  const years: ScrubberYear[] = [];
  const months: ScrubberMonth[] = [];
  let start = 0;
  byYear.forEach((y, i) => {
    const weight = (shares[i] ?? 0) / sum;
    const entries = y.items.map((m, k) => ({
      month: m.month,
      count: m.count,
      position:
        start +
        weight *
          (LABEL_SHARE + ((1 - LABEL_SHARE) * (k + 0.5)) / y.items.length),
    }));
    years.push({ year: y.year, weight, start, months: entries });
    months.push(...entries);
    start += weight;
  });
  return { years, months };
}

/** The month whose tick is nearest to a position along the track (0 to 1, clamped). The pointer's year segment decides the year (a press on a year's label lands in that year, not on the older neighbour's last tick), the nearest tick within it the month. */
export function monthAtPosition(
  model: ScrubberModel,
  position: number,
): string | null {
  const first = model.months[0];
  if (!first) return null;
  const p = Math.min(1, Math.max(0, position));
  const year =
    model.years.find((y) => p >= y.start && p < y.start + y.weight) ??
    model.years[model.years.length - 1];
  const candidates = year && year.months.length > 0 ? year.months : model.months;
  let best = candidates[0] ?? first;
  for (const m of candidates) {
    if (Math.abs(m.position - p) < Math.abs(best.position - p)) best = m;
  }
  return best.month;
}

/** Where a month's tick sits (0 to 1); a month with no photos sits at the tick of the nearest older month with some. */
export function positionOfMonth(
  model: ScrubberModel,
  month: string,
): number | null {
  const found =
    model.months.find((m) => m.month <= month) ??
    model.months[model.months.length - 1];
  return found ? found.position : null;
}

/** The month `delta` ticks away (positive: older), stopping at the ends. */
export function stepMonth(
  model: ScrubberModel,
  month: string,
  delta: number,
): string | null {
  if (model.months.length === 0) return null;
  const at = model.months.findIndex((m) => m.month <= month);
  const index = Math.min(
    model.months.length - 1,
    Math.max(0, (at < 0 ? model.months.length - 1 : at) + delta),
  );
  return model.months[index]?.month ?? null;
}

/** The first (newest) month of the year `delta` years away (positive: older), stopping at the ends. */
export function stepYear(
  model: ScrubberModel,
  month: string,
  delta: number,
): string | null {
  if (model.years.length === 0) return null;
  const year = month.slice(0, 4);
  const at = model.years.findIndex((y) => y.year <= year);
  const index = Math.min(
    model.years.length - 1,
    Math.max(0, (at < 0 ? model.years.length - 1 : at) + delta),
  );
  return model.years[index]?.months[0]?.month ?? null;
}
