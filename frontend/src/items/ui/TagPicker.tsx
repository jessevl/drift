/**
 * @file TagPicker.tsx
 * @description The tag picker: a text field that finds an existing tag or makes a new one, and the existing tags to switch on or off for the items. A tag some of the items have shows a mixed state.
 * Ported from planneer@a73f6b2:frontend/src/components/ui/TagPickerMenu.tsx
 *
 * Enter adds the typed tag, and
 * each suggestion is a real toggle button.
 * Used by: the tag overlay (ItemOverlays), later the side panel's Info tab.
 */
import { useId, useMemo, useState } from 'react';
import { Check, Minus, Plus } from '@/items/icons/lucide';
import type { Item } from '@/items/types';
import { TagBadge } from './TagBadge';

interface TagPickerProps {
  /** Items the tags apply to. */
  items: readonly Item[];
  /** Every tag known in the workspace. */
  known: readonly string[];
  onAdd: (tag: string) => void;
  onRemove: (tag: string) => void;
}

type TagState = 'all' | 'some' | 'none';

function stateOf(tag: string, items: readonly Item[]): TagState {
  const count = items.filter((item) => item.tags?.includes(tag)).length;
  return count === 0 ? 'none' : count === items.length ? 'all' : 'some';
}

export function TagPicker({ items, known, onAdd, onRemove }: TagPickerProps) {
  const [query, setQuery] = useState('');
  const inputId = useId();
  const trimmed = query.trim();

  const tags = useMemo(() => {
    const all = new Set([...known, ...items.flatMap((item) => item.tags ?? [])]);
    const needle = trimmed.toLowerCase();
    return [...all].filter((tag) => tag.toLowerCase().includes(needle)).sort((a, b) => a.localeCompare(b));
  }, [known, items, trimmed]);

  const exists = tags.some((tag) => tag.toLowerCase() === trimmed.toLowerCase());

  const toggle = (tag: string) => (stateOf(tag, items) === 'all' ? onRemove(tag) : onAdd(tag));

  return (
    <div className="flex w-[260px] flex-col gap-1 p-1">
      <label htmlFor={inputId} className="sr-only">
        Tag name
      </label>
      <input
        id={inputId}
        value={query}
        autoFocus
        placeholder="Find or create a tag"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && trimmed) {
            event.preventDefault();
            onAdd(exists ? (tags.find((tag) => tag.toLowerCase() === trimmed.toLowerCase()) ?? trimmed) : trimmed);
            setQuery('');
          }
        }}
        className="h-9 rounded-[var(--radius-tree)] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      />
      <ul className="flex max-h-[220px] flex-col overflow-y-auto" aria-label="Tags">
        {tags.map((tag) => {
          const state = stateOf(tag, items);
          return (
            <li key={tag}>
              <button
                type="button"
                aria-pressed={state === 'all' ? true : state === 'some' ? 'mixed' : false}
                onClick={() => toggle(tag)}
                className="flex h-9 w-full items-center gap-2.5 rounded-[var(--radius-tree)] px-2.5 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              >
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 items-center justify-center rounded-full border ${state === 'none' ? 'border-[var(--line-2)]' : 'border-[var(--coral)] bg-[var(--coral)] text-white'}`}
                >
                  {state === 'all' ? <Check className="h-3 w-3" strokeWidth={2.4} /> : state === 'some' ? <Minus className="h-3 w-3" strokeWidth={2.4} /> : null}
                </span>
                <span className="flex min-w-0 flex-1"><TagBadge tag={tag} /></span>
              </button>
            </li>
          );
        })}
      </ul>
      {trimmed && !exists ? (
        <button
          type="button"
          onClick={() => {
            onAdd(trimmed);
            setQuery('');
          }}
          className="flex h-9 items-center gap-2.5 rounded-[var(--radius-tree)] px-2.5 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <Plus className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
          <span className="truncate">Create “{trimmed}”</span>
        </button>
      ) : null}
      {tags.length === 0 && !trimmed ? <p className="px-2.5 py-2 text-xs text-[var(--ink-2)]">No tags yet. Type to create one.</p> : null}
    </div>
  );
}
