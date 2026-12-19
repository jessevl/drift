/**
 * @file tagUtils.ts
 * @description Tag helpers for tasks: a task keeps its tags in one comma-joined string, so these read, group, sort and collect them.
 * Ported from planneer@a73f6b2:frontend/src/lib/tagUtils.ts
 *
 * The 24 tag colors, the hash-to-color mapping, the per-context color tracking and the suggested tags are gone: tags are
 * neutral pills (coral marks actions and selection only). `collectTagsScoped` takes `list`, the task's `.dtasks` file.
 * Used by: the task selectors, the add-task form, the task views.
 */

/** Sorts items alphabetically by tag; items without one go last. Returns a new array. */
export function sortByTag<T extends { tag?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (!a.tag && !b.tag) return 0;
    if (!a.tag) return 1;
    if (!b.tag) return -1;
    return a.tag.localeCompare(b.tag);
  });
}

/** Groups items by their tag; items without one are under the empty string. */
export function groupByTag<T extends { tag?: string }>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const tag = item.tag || '';
    const existing = groups.get(tag) || [];
    existing.push(item);
    groups.set(tag, existing);
  }
  return groups;
}

/** Splits a comma-joined tag string into clean tags; empty or missing input gives []. */
export function parseTags(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The unique tags of a list of tasks, sorted. */
export function getUniqueTags<T extends { tag?: string }>(items: T[]): string[] {
  const tags = new Set<string>();
  for (const item of items) parseTags(item.tag).forEach((t) => tags.add(t));
  return Array.from(tags).sort();
}

/**
 * The tags to suggest for a task: those of the tasks in its list, or every tag when it has no list yet or `showAllTags`
 * is set.
 */
export function collectTagsScoped(tasks: Array<{ tag?: string; list?: string }>, list?: string | null, showAllTags?: boolean): string[] {
  if (!list || showAllTags) return getUniqueTags(tasks);
  return getUniqueTags(tasks.filter((t) => t.list === list));
}
