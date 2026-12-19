/**
 * @file taskStep.ts
 * @description The task before and after the open one in the list on screen (the rows of the regions marked `data-task-keys`, in the order they are drawn), for the panel's Previous and Next buttons. Reads the page the way j/k do, so it follows grouping, sorting and filters.
 * Used by: TaskDetailPane.
 */

/** The ids of the rows on screen, in order. */
export function visibleTaskIds(root: ParentNode = document): string[] {
  return [...root.querySelectorAll<HTMLElement>('[data-task-keys] [data-task-id]')].map((el) => el.dataset.taskId ?? '').filter(Boolean);
}

/** The id `by` steps from `id` (-1 before, 1 after) among `ids`, or null at the ends or when `id` is not there. */
export function stepId(ids: readonly string[], id: string, by: -1 | 1): string | null {
  const at = ids.indexOf(id);
  if (at < 0) return null;
  return ids[at + by] ?? null;
}

/** Brings the row of `id` into view when it is off screen. */
export function revealTask(id: string): void {
  document.querySelector(`[data-task-keys] [data-task-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
}
