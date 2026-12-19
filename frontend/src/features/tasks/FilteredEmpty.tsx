/**
 * @file FilteredEmpty.tsx
 * @description The empty state of a view whose filter (or saved view) matches nothing, drawn like the other empty states (the clay picture, a title, one plain sentence): "Nothing in “Waiting on me”" for a saved view, "No tasks match this filter" otherwise. Two ways out: "Change filter" opens the Filter panel of the view, and the clearing button ("Clear filter", or "Show all tasks" for a saved view, which is left as it is).
 *
 * Used by: the tasks landing and the task list view.
 */
import type { ReactNode } from 'react';
import { OPEN_FILTER_EVENT } from './filterEvent';
import { EmptyState } from '@frameer/components/ui/EmptyState';

const BUTTON = 'h-9 rounded-full border border-[var(--line-2)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--paper-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

interface FilteredEmptyProps {
  /** The saved view's name, when the filter is a saved view. */
  viewName?: string | undefined;
  /** Explains what the filter hides (a list's completed tasks, say). */
  detail?: ReactNode;
  onClear: () => void;
  clearLabel: string;
}

export function FilteredEmpty({ viewName, detail, onClear, clearLabel }: FilteredEmptyProps) {
  return (
    <EmptyState
      kind="clear"
      testId="filtered-empty"
      title={viewName ? `Nothing in “${viewName}”` : 'No tasks match this filter'}
      action={
        <span className="flex flex-wrap justify-center gap-2">
          <button type="button" onClick={(event) => window.dispatchEvent(new CustomEvent(OPEN_FILTER_EVENT, { detail: event.currentTarget }))} className={BUTTON}>
            Change filter
          </button>
          <button type="button" onClick={onClear} className={BUTTON}>
            {clearLabel}
          </button>
        </span>
      }
    >
      {detail ?? (viewName ? 'No task fits this view right now. Change what it looks for, or see everything.' : 'The filter hides every task here. Change it, or clear it to see them.')}
    </EmptyState>
  );
}
