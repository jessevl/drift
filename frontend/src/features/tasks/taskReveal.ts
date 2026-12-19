/**
 * @file taskReveal.ts
 * @description Finds out whether a task row is in view and, when it is not, scrolls to it and lets it glow for a moment. A task added to a section far down a list, or to a list the view is not on, has to be findable: the "Added to … · Show" toast uses this, and quick add scrolls to a new row this view draws out of sight (All tasks grouped by list puts it far down its group).
 * The glow is a Web Animation on the row (a coral wash that fades), so no global stylesheet is needed.
 * Used by: the quick-add field.
 */

/** On a phone the lists scroll under the header and the tab bar: rows resting under them are not in view. */
const PHONE_TOP = 64;
const PHONE_BOTTOM = 96;

function rowOf(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(id)}"]`);
}

/** The nearest ancestor that scrolls, or null when the page itself does. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if ((overflowY === 'auto' || overflowY === 'scroll') && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return null;
}

/** True when the view draws a row for the task with a box of its own (it may be out of sight, far down a group; not in a folded or hidden part). */
export function isTaskDrawn(id: string): boolean {
  const row = rowOf(id);
  return row !== null && row.getClientRects().length > 0;
}

/** True when the task's row is drawn and fully inside what the person can see (not under the bars). */
export function isTaskInView(id: string): boolean {
  const row = rowOf(id);
  if (!row) return false;
  const rect = row.getBoundingClientRect();
  const box = scrollerOf(row)?.getBoundingClientRect();
  const phone = window.innerWidth < 768;
  const top = Math.max(0, box?.top ?? 0) + (phone ? PHONE_TOP : 0);
  const bottom = Math.min(window.innerHeight, box?.bottom ?? window.innerHeight) - (phone ? PHONE_BOTTOM : 8);
  return rect.height > 0 && rect.top >= top && rect.bottom <= bottom;
}

/** Scrolls to the task's row and washes it in coral for a moment. Waits briefly for the row to be drawn (the list may be opening). Resolves false when it never appears. */
export async function glowTask(id: string, waitMs = 1500): Promise<boolean> {
  const started = performance.now();
  let row = rowOf(id);
  while (!row && performance.now() - started < waitMs) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    row = rowOf(id);
  }
  if (!row) return false;
  row.scrollIntoView({ block: 'center' });
  row.animate([{ backgroundColor: 'var(--coral-soft)' }, { backgroundColor: 'var(--coral-soft)', offset: 0.55 }, { backgroundColor: 'transparent' }], { duration: 1800, easing: 'ease-out' });
  return true;
}
