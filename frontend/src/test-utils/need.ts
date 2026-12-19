/**
 * @file need.ts
 * @description Narrows a value a test just arranged (a DOM node it built, the first of a list) without a non-null assertion: it throws with a clear message when the value is missing.
 * Used by: tests.
 */
export function need<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`Expected the ${what} to exist`);
  return value;
}
