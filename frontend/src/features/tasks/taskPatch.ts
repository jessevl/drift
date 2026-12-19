/**
 * @file taskPatch.ts
 * @description The rules that tie a task's fields together when one changes: a repeat is anchored to the due date (clearing the date clears the repeat and the time of day, a new date moves the anchor), and a task moved to another list leaves its section behind.
 * Based on planneer@a73f6b2:frontend/src/components/tasks/AddTaskForm.tsx (the effects that kept recurrence and parent in step)
 *
 * The rules apply to the patch itself, not in effects of the form: those would loop when the saved copy differs by the
 * anchor date.
 * Used by: the task form, the detail pane and the task panel's property rows.
 */
import type { Task } from './types';

type Fields = Pick<Task, 'dueDate' | 'recurrence' | 'list' | 'sectionId'>;

/** The patch with the follow-on changes its fields imply, given the task as it is now. */
export function normalizePatch(current: Fields, patch: Partial<Task>): Partial<Task> {
  const next: Partial<Task> = { ...patch };

  if ('dueDate' in patch) {
    const recurrence = 'recurrence' in patch ? patch.recurrence : current.recurrence;
    if (!patch.dueDate) {
      // A repeat and a time of day need a date to hang on.
      if (recurrence) next.recurrence = undefined;
      next.dueTime = undefined;
    } else if (recurrence && recurrence.anchorDate !== patch.dueDate) {
      next.recurrence = { ...recurrence, anchorDate: patch.dueDate };
    }
  }

  if (patch.list !== undefined && patch.list !== current.list && !('sectionId' in patch)) next.sectionId = undefined;

  return next;
}
