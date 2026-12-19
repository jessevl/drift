/**
 * @file cycleList.ts
 * @description Which task list Tab picks in the quick-add field: the next one after the current target (Shift+Tab: the previous), wrapping around. Pure, so it is tested.
 *
 * Used by: QuickAdd.
 */

/** The id after (or, going back, before) `currentId` in `ids`; the first (or last) when it is not in the list. */
export function cycleListId(ids: readonly string[], currentId: string | undefined, backwards: boolean): string | undefined {
  if (ids.length === 0) return undefined;
  const index = currentId === undefined ? -1 : ids.indexOf(currentId);
  if (index === -1) return backwards ? ids[ids.length - 1] : ids[0];
  return ids[(index + (backwards ? ids.length - 1 : 1)) % ids.length];
}
