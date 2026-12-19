/**
 * @file dom.ts
 * @description Small helpers for tests that pick one element or value out of a list without a non-null assertion: they throw a readable error when it is missing.
 * Used by: component tests.
 */

/** The element at an index (negative counts from the end); fails the test when there is none. */
export function nth<T>(list: readonly T[], index: number): T {
  const value = list.at(index);
  if (value === undefined) throw new Error(`Expected an item at index ${index}, but the list has ${list.length}`);
  return value;
}

/** The first value the predicate accepts; fails the test when there is none. */
export function must<T>(list: readonly T[], predicate: (value: T) => boolean): T {
  const value = list.find(predicate);
  if (value === undefined) throw new Error('Expected a matching item, found none');
  return value;
}
