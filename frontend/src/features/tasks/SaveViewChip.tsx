/**
 * @file SaveViewChip.tsx
 * @description The Save view button of a landing view that keeps its filter (in the docked bar; on a phone beside quick add): "Save as view" asks for a name and stores the current filter, grouping, sort and display as a view in the Tasks pane; on a saved view the button carries its name and opens Rename and Delete (Undo in the toast brings it back).
 * Used by: the tasks tools (landing views other than Today).
 */
import { useState } from 'react';
import { Bookmark, BookmarkPlus, Trash2 } from '@/items/icons/lucide';
import { toastSuccess } from '@frameer/components';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';

export interface SaveViewActions {
  /** The name of the saved view that is open; absent on a plain landing view. */
  name?: string | undefined;
  onSave: (name: string) => void;
  onRename: (name: string) => void;
  /** Deletes the view and returns what puts it back. */
  onDelete: () => () => void;
}

const BUTTON = 'flex h-8 items-center gap-2 rounded-[var(--radius-tree)] px-2.5 text-sm outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

export function SaveViewChip({ actions }: { actions: SaveViewActions }) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const [name, setName] = useState('');
  const saved = actions.name !== undefined;
  const close = () => setAnchor(null);
  return (
    <>
      {saved ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={anchor !== null}
          aria-label={`Saved view ${actions.name}`}
          onClick={(event) => {
            setName(actions.name ?? '');
            setAnchor(anchorOf(event.currentTarget));
          }}
          className="flex h-11 max-w-[220px] flex-none items-center gap-1.5 rounded-[var(--radius-tab)] border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-expanded:bg-[var(--active)] md:h-9"
        >
          <Bookmark className="h-4 w-4 flex-none text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
          <span className="truncate">{actions.name}</span>
        </button>
      ) : (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={anchor !== null}
          onClick={(event) => {
            setName('');
            setAnchor(anchorOf(event.currentTarget));
          }}
          className="flex h-11 flex-none items-center gap-1.5 rounded-[var(--radius-tab)] border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-expanded:bg-[var(--active)] md:h-9"
        >
          <BookmarkPlus className="h-4 w-4 flex-none text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
          Save as view
        </button>
      )}
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={close} label={saved ? 'Saved view' : 'Save as view'}>
          <div className="flex w-[260px] flex-col">
            <form
              className="flex items-center gap-1.5 p-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                const trimmed = name.trim();
                if (!trimmed) return;
                if (saved) actions.onRename(trimmed);
                else actions.onSave(trimmed);
                close();
              }}
            >
              <label className="sr-only" htmlFor="landing-view-name">
                Name of the view
              </label>
              <input
                id="landing-view-name"
                value={name}
                autoFocus
                onChange={(event) => setName(event.target.value)}
                placeholder="Name this view"
                className="h-9 min-w-0 flex-1 rounded-[var(--radius-tree)] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              />
              <button type="submit" aria-label={saved ? 'Rename view' : 'Save view'} disabled={name.trim() === ''} className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45">
                <BookmarkPlus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
              </button>
            </form>
            {saved ? (
              <button
                type="button"
                className={`${BUTTON} text-[var(--coral-ink)]`}
                onClick={() => {
                  close();
                  toastSuccess(`Deleted view “${actions.name}”`, actions.onDelete());
                }}
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                Delete view
              </button>
            ) : null}
          </div>
        </FloatingPanel>
      ) : null}
    </>
  );
}
