/**
 * @file SavedViews.tsx
 * @description The saved views section of the View panel of a task list: the saved views to apply or delete, and a field to save the current presentation under a name.
 * Based on planneer@a73f6b2:frontend/src/components/ui/SavedViewsBar.tsx
 *
 * Used by: the tasks tools (task lists only: the views are kept in the list's document).
 */
import { useState } from 'react';
import { Bookmark, BookmarkPlus, Trash2 } from '@/items/icons/lucide';
import { newSavedViewId, type SavedTaskView, type TaskView } from './viewConfig';

export interface SavedViewActions {
  views: readonly SavedTaskView[];
  onApply: (view: SavedTaskView) => void;
  onDelete: (view: SavedTaskView) => void;
  /** Saves the current presentation under this name. */
  onSave: (saved: SavedTaskView) => void;
}

export function SavedViews({ saved, view, onClose }: { saved: SavedViewActions; view: TaskView; onClose: () => void }) {
  const [name, setName] = useState('');
  return (
    <div className="flex flex-col">
      <div className="mx-1 my-1 h-px bg-[var(--line)]" />
      <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Saved views</p>
      {saved.views.length === 0 ? <p className="px-2.5 pb-2 text-[13px] text-[var(--ink-2)]">Save the mode, grouping, sort and filters you have now.</p> : null}
      <ul className="flex flex-col">
        {saved.views.map((s) => (
          <li key={s.id} className="flex items-center">
            <button
              type="button"
              onClick={() => {
                saved.onApply(s);
                onClose();
              }}
              className="flex h-9 min-w-0 flex-1 items-center gap-2.5 rounded-[var(--radius-tree)] px-2.5 text-left text-sm outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <Bookmark className="h-4 w-4 flex-shrink-0 text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
              <span className="truncate">{s.name}</span>
            </button>
            <button
              type="button"
              aria-label={`Delete saved view ${s.name}`}
              onClick={() => saved.onDelete(s)}
              className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex items-center gap-1.5 p-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();
          if (!trimmed) return;
          saved.onSave({ id: newSavedViewId(), name: trimmed, order: saved.views.length, view });
          setName('');
        }}
      >
        <label className="sr-only" htmlFor="saved-task-view-name">
          Name of the saved view
        </label>
        <input
          id="saved-task-view-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Name this view"
          className="h-8 min-w-0 flex-1 rounded-[var(--radius-tree)] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        />
        <button type="submit" aria-label="Save view" disabled={name.trim() === ''} className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45">
          <BookmarkPlus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
