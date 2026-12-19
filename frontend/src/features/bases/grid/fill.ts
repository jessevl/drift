/**
 * @file fill.ts
 * @description Filling cells as a spreadsheet does: ⌘D fills a range down from its first row, ⌘R right from its first column, and the fill handle drags a selection down or right over new cells. Two or more numbers (or dates) continue their series (1, 2 gives 3, 4; Mar 1, Mar 8 gives Mar 15); anything else repeats. Pure: returns the cell changes, which the grid writes as one undo step.
 * Used by: the grid (keys and the fill handle).
 */
import { cellText, parseCellText } from '@/items/bases/format';
import type { BaseRow, CellValue, FieldDef } from '@/items/bases/types';
import { isWritable, type CellChanges } from './clipboard';
import type { Range } from './selection';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

const dayNumber = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / MS_PER_DAY;
const dayText = (n: number) => new Date(n * MS_PER_DAY).toISOString().slice(0, 10);

/** The k-th value of the series the seed starts (k counts from the seed's first value), or null when the seed is no series. */
export function seriesOf(seed: readonly CellValue[]): ((k: number) => CellValue) | null {
  if (seed.length < 2) return null;
  if (seed.every((v) => typeof v === 'number')) {
    const nums = seed as number[];
    const last = nums[nums.length - 1] ?? 0;
    const step = last - (nums[nums.length - 2] ?? 0);
    return (k) => last + step * (k - (nums.length - 1));
  }
  if (seed.every((v) => typeof v === 'string' && DAY.test(v))) {
    const days = (seed as string[]).map(dayNumber);
    const last = days[days.length - 1] ?? 0;
    const step = last - (days[days.length - 2] ?? 0);
    return (k) => dayText(last + step * (k - (days.length - 1)));
  }
  return null;
}

/** A value of one field written into another: as it is between fields of one type (options only within one field), else through its text. */
function carry(from: FieldDef, to: FieldDef, value: CellValue): CellValue | undefined {
  if (value === undefined || value === null) return null;
  const optionTypes = from.type === 'select' || from.type === 'multiSelect' || from.type === 'status';
  if (from.id === to.id || (from.type === to.type && !optionTypes)) return value;
  const parsed = parseCellText(to, cellText(from, value));
  return parsed.ok ? parsed.value : undefined;
}

/**
 * The changes that fill `target` from `source`, which is its top-left part: the rows below the source (down) or the
 * columns to its right (right). Each column (down) or row (right) of the source is a seed.
 */
export function fillCells(rows: BaseRow[], fields: FieldDef[], source: Range, target: Range): CellChanges {
  const changes: CellChanges = {};
  const put = (row: BaseRow | undefined, field: FieldDef | undefined, value: CellValue | undefined) => {
    if (row && field && isWritable(field) && value !== undefined) (changes[row.id] ??= {})[field.id] = value ?? null;
  };
  if (target.bottom > source.bottom) {
    for (let c = source.left; c <= source.right; c++) {
      const field = fields[c];
      if (!field) continue;
      const seed = rows.slice(source.top, source.bottom + 1).map((r) => r.data[field.id] ?? null);
      const series = field.type === 'number' || field.type === 'date' ? seriesOf(seed) : null;
      for (let r = source.bottom + 1; r <= target.bottom; r++) {
        const k = r - source.top;
        put(rows[r], field, series ? series(k) : (seed[k % seed.length] ?? null));
      }
    }
  }
  if (target.right > source.right) {
    for (let r = source.top; r <= source.bottom; r++) {
      const row = rows[r];
      if (!row) continue;
      const seedFields = fields.slice(source.left, source.right + 1);
      const seed = seedFields.map((f) => row.data[f.id] ?? null);
      const series = seedFields.every((f) => f.type === 'number') || seedFields.every((f) => f.type === 'date') ? seriesOf(seed) : null;
      for (let c = source.right + 1; c <= target.right; c++) {
        const k = c - source.left;
        const to = fields[c];
        const from = seedFields[k % seedFields.length];
        if (!to || !from) continue;
        put(row, to, series ? carry(from, to, series(k)) : carry(from, to, seed[k % seed.length] ?? null));
      }
    }
  }
  return changes;
}

/** Two seeds when the range is long enough for a series and its first two values make one; otherwise the first alone repeats. */
function seedSize(values: CellValue[], length: number): number {
  return length >= 3 && seriesOf(values.slice(0, 2)) !== null ? 2 : 1;
}

/** ⌘D: fills the range down from its first row (a series when its first two rows of a number or date column make one). */
export function fillDown(rows: BaseRow[], fields: FieldDef[], range: Range): CellChanges {
  if (range.bottom <= range.top) return {};
  const changes: CellChanges = {};
  for (let c = range.left; c <= range.right; c++) {
    const field = fields[c];
    if (!field) continue;
    const firstTwo = [rows[range.top]?.data[field.id] ?? null, rows[range.top + 1]?.data[field.id] ?? null];
    const n = field.type === 'number' || field.type === 'date' ? seedSize(firstTwo, range.bottom - range.top + 1) : 1;
    const part = fillCells(rows, fields, { ...range, left: c, right: c, bottom: range.top + n - 1 }, { ...range, left: c, right: c });
    for (const [id, cells] of Object.entries(part)) Object.assign((changes[id] ??= {}), cells);
  }
  return changes;
}

/** ⌘R: fills the range right from its first column, carrying each value into the field of its column. */
export function fillRight(rows: BaseRow[], fields: FieldDef[], range: Range): CellChanges {
  if (range.right <= range.left) return {};
  return fillCells(rows, fields, { ...range, right: range.left }, range);
}
