/**
 * @file photosSize.ts
 * @description The Photos view's photo size as plain values: five steps from small to large previews (separate from the grouping level), stepping, how many photos fill a row at each step (the justified rows' target height follows from it), the columns of the Months and Years cards, and the stored choice (guarded `localStorage`). Every step differs from its neighbours at any width: a ladder of photos per row (and of card columns) that ends at one per row, rather than a height multiplier that the width and the viewport clamp into identical steps.
 * Used by: PhotosView, the bar, the gesture and keyboard handlers, rowsModel.
 */

/** Small to large; the index is the slider's value. */
export const SIZE_STEPS = 5;
export type PhotoSize = 0 | 1 | 2 | 3 | 4;

/** The step that gives today's tile sizes, so nothing changes for anyone who does not touch the slider. */
export const DEFAULT_SIZE: PhotoSize = 1;

/** Each step's tile width against the default's, from the smallest step to the largest: the ladder the photos per row are built from. */
export const SIZE_FACTORS: readonly number[] = [0.7, 1, 1.43, 2.06, Infinity];

export const SIZE_LABELS: readonly string[] = ["Smallest", "Small", "Medium", "Large", "Largest"];

/** The aspect the ladder is reckoned in: a 3:2 photo, the most common. */
const REF_ASPECT = 1.5;
/** The least a step must change the photos per row against its neighbour, so no two steps look the same. */
const MIN_STEP_RATIO = 1.33;

export function isSize(value: unknown): value is PhotoSize {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < SIZE_STEPS;
}

/** One step toward large (`bigger`) or small (`smaller`) previews. Stops at the ends. */
export function stepSize(size: PhotoSize, direction: "bigger" | "smaller"): PhotoSize {
  const next = size + (direction === "bigger" ? 1 : -1);
  return isSize(next) ? next : size;
}

/**
 * How many 3:2 photos fill a row at each step, smallest tiles first. The largest step is one photo per row; every step
 * holds at least a third more photos than the next larger one, so the five steps always look different, also on a phone
 * where the default's tiles would otherwise already be nearly as wide as the screen. Where there is room (a desktop) the
 * default step is today's size: `width / baseTileWidth` photos.
 */
export function photosPerRow(width: number, baseTileWidth: number): number[] {
  const wanted = (factor: number) => (Number.isFinite(factor) ? width / (baseTileWidth * factor) : 1);
  const counts = new Array<number>(SIZE_STEPS).fill(1);
  for (let step = SIZE_STEPS - 2; step >= 0; step--) {
    counts[step] = Math.max(wanted(SIZE_FACTORS[step] ?? 1), (counts[step + 1] ?? 1) * MIN_STEP_RATIO);
  }
  return counts;
}

/**
 * The target height of justified rows at a step, for a level whose default rows are `base` px high: the height that puts
 * the step's photos per row (`photosPerRow`) across `width`. Never taller than `maxHeight` (a share of the viewport).
 */
export function scaledTarget(base: number, size: PhotoSize, width: number, maxHeight = Infinity): number {
  if (width <= 0) return Math.max(1, Math.round(base));
  const perRow = photosPerRow(width, base * REF_ASPECT)[size] ?? 1;
  const wanted = width / (REF_ASPECT * perRow);
  return Math.max(1, Math.round(Math.min(wanted, maxHeight)));
}

/**
 * Columns of the cards grid: 3 on a phone up to 6 on a wide screen at the default step, one more at the smallest step,
 * and down to the base less three at the largest, but always one column fewer per step so every step differs (on a phone
 * that is 5, 4, 3, 2, 1).
 */
export function cardColumnsFor(width: number, size: PhotoSize): number {
  const base = Math.min(6, Math.max(3, Math.round(width / 230)));
  const columns = new Array<number>(SIZE_STEPS).fill(1);
  columns[SIZE_STEPS - 1] = Math.max(1, base - 3);
  for (let step = SIZE_STEPS - 2; step >= 0; step--) {
    columns[step] = Math.max((columns[step + 1] ?? 1) + 1, base + 1 - step);
  }
  return columns[size] ?? base;
}

export const SIZE_STORAGE_KEY = "drift-photos-tile-size";

export function readStoredSize(): PhotoSize {
  try {
    const stored = Number(localStorage.getItem(SIZE_STORAGE_KEY));
    if (localStorage.getItem(SIZE_STORAGE_KEY) !== null && isSize(stored)) return stored;
  } catch {
    // Storage can be blocked; the default applies.
  }
  return DEFAULT_SIZE;
}

export function storeSize(size: PhotoSize): void {
  try {
    localStorage.setItem(SIZE_STORAGE_KEY, String(size));
  } catch {
    // The choice only lasts for this visit.
  }
}
