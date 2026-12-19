/**
 * @file order.ts
 * @description Fractional index keys for row order, the TypeScript twin of backend/internal/bases/order.go: base62 strings in ASCII order, so a row inserted between two others writes only itself.
 * Used by: the row store (new rows), the grid (insert above and below, drag to reorder).
 */

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;
const WIDTH = 6;

/** The key length at which the server rebalances (docs/api/bases.md). */
export const MAX_ORDER_LENGTH = 40;

const digitIndex = (c: string): number => DIGITS.indexOf(c);

/** A key strictly between a and b ('' means before everything, or after everything). Returns '' when there is no room. */
export function orderBetween(a: string, b: string): string {
  if (b !== '' && a >= b) throw new Error('orderBetween needs a < b');
  let out = '';
  let upper = b;
  for (let i = 0; i < 4 * MAX_ORDER_LENGTH; i++) {
    const lo = i < a.length ? digitIndex(a.charAt(i)) : 0;
    let hi = BASE;
    if (upper !== '') hi = i < upper.length ? digitIndex(upper.charAt(i)) : 0;
    if (lo + 1 < hi) return out + DIGITS.charAt(Math.floor((lo + hi) / 2));
    out += DIGITS.charAt(lo);
    if (hi === lo + 1 && upper !== '') upper = '';
  }
  return '';
}

/** A key after a, and after every key that starts with a. Appended rows get six-character keys. */
export function orderAfter(a: string): string {
  if (a === '') return 'V00000';
  if (a.length < WIDTH) {
    const last = digitIndex(a.charAt(a.length - 1));
    return last < BASE - 1 ? a.slice(0, -1) + DIGITS.charAt(last + 1) : `${a}1`;
  }
  const buf = a.slice(0, WIDTH).split('');
  for (let i = WIDTH - 1; i >= 0; i--) {
    const d = digitIndex(buf[i] ?? '0');
    if (d < BASE - 1) {
      buf[i] = DIGITS.charAt(d + 1);
      return buf.join('');
    }
    buf[i] = DIGITS.charAt(0);
  }
  return `${a}V`;
}

/**
 * A key between two neighbours, either of which may be missing. When there is no room (only possible between a key and
 * the same key followed by zeros, which the server's rebalance prevents) the row goes to the end, never to a
 * duplicate position.
 */
export function orderBetweenNeighbours(before: string | undefined, after: string | undefined): string {
  if (after === undefined || after === '') return orderAfter(before ?? '');
  return orderBetween(before ?? '', after) || orderAfter(after);
}
