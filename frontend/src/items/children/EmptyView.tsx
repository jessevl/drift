/**
 * @file EmptyView.tsx
 * @description The body of an empty listing: an illustration, the sentence and its one action, or "Nothing here matches these filters" with Clear filters.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageCollection.tsx (the empty collection state)
 *
 * Used by: ChildrenView.
 */
import type { ItemType } from '@/generated/itemTypes';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import type { EmptyState as EmptyCopy } from './emptyStates';

interface EmptyViewProps {
  /** Filters are applied, so the folder may have items that are hidden. */
  filtered: boolean;
  state: EmptyCopy;
  onCreate: (type: ItemType) => void;
  onClearFilters: () => void;
  onUpload: () => void;
}

export function EmptyView({ filtered, state, onCreate, onClearFilters, onUpload }: EmptyViewProps) {
  const Icon = state.action.icon;
  const UploadIcon = state.upload?.icon;
  const button = 'flex h-10 items-center gap-2 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-4 text-sm font-medium text-[var(--ink)] shadow-[var(--shadow-pill)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
  return (
    <EmptyState
      kind={filtered ? 'search' : 'folder'}
      testId="children-empty"
      className="!py-12"
      action={
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button type="button" onClick={() => (filtered ? onClearFilters() : onCreate(state.action.create))} className={button}>
            {filtered ? null : <Icon className="h-4 w-4 text-[var(--coral-ink)]" strokeWidth={1.7} aria-hidden="true" />}
            {filtered ? 'Clear filters' : state.action.label}
          </button>
          {!filtered && state.upload && UploadIcon ? (
            <button type="button" onClick={onUpload} className={button}>
              <UploadIcon className="h-4 w-4 text-[var(--coral-ink)]" strokeWidth={1.7} aria-hidden="true" />
              {state.upload.label}
            </button>
          ) : null}
        </div>
      }
    >
      {filtered ? 'Nothing here matches these filters.' : state.text}
    </EmptyState>
  );
}
