/**
 * @file recentBlocks.ts
 * @description The blocks a person inserted lately, for the slash menu: remembering a use (newest first, no repeats, a short list), and moving those blocks to a "Recent" group at the top. The list is kept in this browser only; a missing or damaged store reads as empty.
 *
 * Used by: page-editor's slash menu.
 */

/** How many recently used blocks the menu keeps. */
export const RECENT_LIMIT = 4;

export const RECENT_GROUP = 'Recent';

const STORAGE_KEY = 'drift-slash-recent';

/** The list after using `type`: it comes first, an earlier use of it is dropped, and the list stays short. */
export function recordUse(recent: readonly string[], type: string, limit: number = RECENT_LIMIT): string[] {
  return [type, ...recent.filter((entry) => entry !== type)].slice(0, limit);
}

/**
 * The options with the recently used ones first, in the order of use, moved into the "Recent" group (moved, not copied, so a block is listed once). Types that are no longer offered are skipped.
 * `keyOf` names an option in the recent list (its type unless given: a type with several entries keys them apart).
 */
export function recentFirst<T extends { type: string; group: string }>(options: readonly T[], recent: readonly string[], keyOf: (option: T) => string = (option) => option.type): T[] {
  const byKey = new Map(options.map((option) => [keyOf(option), option]));
  const used = recent.flatMap((key) => {
    const option = byKey.get(key);
    return option ? [{ ...option, group: RECENT_GROUP }] : [];
  });
  const usedKeys = new Set(used.map(keyOf));
  return [...used, ...options.filter((option) => !usedKeys.has(keyOf(option)))];
}

export function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string').slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function writeRecent(recent: readonly string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(recent));
  } catch {
    // Private mode or a full store: the menu simply forgets.
  }
}
