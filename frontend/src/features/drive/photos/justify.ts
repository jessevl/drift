/**
 * @file justify.ts
 * @description Justified rows: photos placed left to right until a row is full, then the row is scaled so it fills the width exactly while every photo keeps its aspect ratio. Pure and allocation-light, so 10,000 photos lay out in a few milliseconds.
 * Used by: rowsModel.
 *
 * Greedy with one look-back: when the next photo would overfill the row, the row keeps it or leaves it for the next row,
 * whichever lands closer to the target height. The last row of a group keeps the target height and is not stretched
 * when it fills less than 60% of the width, unless `fillLast` asks for full rows only (edge to edge on a phone, where a
 * ragged end reads as a hole): then the end of the group is laid out again so every row fills the width. Widths are whole pixels that add up to the row width exactly.
 */

export interface JustifyOptions {
  targetHeight: number;
  gap: number;
  /** A row may be stretched taller than the target by at most this factor to fill the width. */
  maxStretch?: number;
  /** Fills the width with the last row too, whatever it holds. */
  fillLast?: boolean;
}

export interface JustifiedRow<T> {
  items: T[];
  /** Whole pixels. */
  height: number;
  /** One per item; they add up to the width minus the gaps when the row is full. */
  widths: number[];
  /** The row fills the whole width (false for a short last row). */
  full: boolean;
}

/** Below this share of the width, the last row of a group is left at the target height. */
export const LAST_ROW_MIN_FILL = 0.6;
const DEFAULT_MAX_STRETCH = 1.3;
/** The tallest a row may get, as a share of the target, when it must fill the width: past this its photos are cropped instead. */
export const MAX_FILL_STRETCH = 1.7;

/** Whole-pixel widths proportional to `weights` that add up to `total` (the largest remainders get the spare pixels). */
export function apportion(weights: readonly number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (w / sum) * total);
  const widths = exact.map(Math.floor);
  let spare = total - widths.reduce((a, b) => a + b, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (
    let i = 0;
    spare > 0 && order.length > 0;
    i = (i + 1) % order.length, spare--
  ) {
    const at = order[i]?.index ?? 0;
    widths[at] = (widths[at] ?? 0) + 1;
  }
  return widths;
}

function fitted<T extends { aspect: number }>(
  items: T[],
  width: number,
  gap: number,
): JustifiedRow<T> {
  const room = width - gap * (items.length - 1);
  const aspects = items.map((i) => i.aspect);
  const sum = aspects.reduce((a, b) => a + b, 0);
  return {
    items,
    height: Math.max(1, Math.round(room / sum)),
    widths: apportion(aspects, Math.max(items.length, room)),
    full: true,
  };
}

/**
 * The end of a group whose last row is short, as full rows: the short row stretched, joined with the row before it, or
 * both split anew, whichever keeps the row that strays most from the target height closest to it.
 */
function filledEnd<T extends { aspect: number }>(before: JustifiedRow<T> | undefined, last: readonly T[], width: number, gap: number, target: number): JustifiedRow<T>[] {
  const items = [...(before?.items ?? []), ...last];
  const strayed = (rows: readonly JustifiedRow<T>[]) => Math.max(...rows.map((row) => Math.abs(Math.log(row.height / target))));
  let best = [fitted(items, width, gap)];
  if (before)
    for (let cut = 1; cut < items.length; cut++) {
      const split = [fitted(items.slice(0, cut), width, gap), fitted(items.slice(cut), width, gap)];
      if (strayed(split) < strayed(best)) best = split;
    }
  const tallest = Math.round(target * MAX_FILL_STRETCH);
  return best.map((row) => ({ ...row, height: Math.min(row.height, tallest) }));
}

/** Lays `items` (each with its `aspect`) out in rows of `width` pixels. */
export function layoutRows<T extends { aspect: number }>(
  items: readonly T[],
  width: number,
  options: JustifyOptions,
): JustifiedRow<T>[] {
  const { targetHeight, gap } = options;
  const maxStretch = options.maxStretch ?? DEFAULT_MAX_STRETCH;
  const rows: JustifiedRow<T>[] = [];
  if (width <= 0) return rows;

  /** The height a row of these photos would have if it filled the width. */
  const heightOf = (aspectSum: number, count: number) =>
    (width - gap * (count - 1)) / aspectSum;

  let row: T[] = [];
  let aspectSum = 0;
  for (const item of items) {
    const withItem = aspectSum + item.aspect;
    const heightWith = heightOf(withItem, row.length + 1);
    if (row.length > 0 && heightWith < targetHeight) {
      // Adding the photo fills the row. Keep it, or end the row before it, whichever is closer to the target height.
      const heightWithout = heightOf(aspectSum, row.length);
      const keep =
        heightWithout > targetHeight * maxStretch ||
        targetHeight - heightWith <= heightWithout - targetHeight;
      if (keep) {
        row.push(item);
        rows.push(fitted(row, width, gap));
        row = [];
        aspectSum = 0;
      } else {
        rows.push(fitted(row, width, gap));
        row = [item];
        aspectSum = item.aspect;
      }
      continue;
    }
    row.push(item);
    aspectSum = withItem;
    if (row.length === 1 && heightWith <= targetHeight) {
      // A single photo that already fills the row alone (a very wide panorama at a small width).
      rows.push(fitted(row, width, gap));
      row = [];
      aspectSum = 0;
    }
  }
  if (row.length > 0) {
    const natural = row.map((i) => Math.round(i.aspect * targetHeight));
    const used = natural.reduce((a, b) => a + b, 0) + gap * (row.length - 1);
    const stretch = heightOf(aspectSum, row.length) / targetHeight;
    if (used / width >= LAST_ROW_MIN_FILL && stretch <= maxStretch)
      rows.push(fitted(row, width, gap));
    else if (options.fillLast) rows.push(...filledEnd(rows.pop(), row, width, gap, targetHeight));
    else
      rows.push({
        items: row,
        height: targetHeight,
        widths: natural,
        full: false,
      });
  }
  return rows;
}
