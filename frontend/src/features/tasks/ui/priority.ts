/**
 * @file priority.ts
 * @description The three priorities in display order, and the CSS color each one's circle uses.
 * Based on planneer@a73f6b2:frontend/src/lib/design-system.ts (priorityClasses)
 *
 * The colors are the `--priority-*` variables of `styles/tasks.css`, so light and dark mode each get their own.
 * Used by: the task checkbox, the priority property, the priority filter.
 */
import type { Priority } from '../types';

export const PRIORITIES: readonly Priority[] = ['High', 'Medium', 'Low'];

/** The CSS color of a priority's circle; no priority gets the quiet control border color. */
export function priorityColor(priority: Priority | undefined): string {
  switch (priority) {
    case 'High':
      return 'var(--priority-high)';
    case 'Medium':
      return 'var(--priority-medium)';
    case 'Low':
      return 'var(--priority-low)';
    default:
      return 'var(--priority-none)';
  }
}
