/**
 * @file TagsPanel.tsx
 * @description The picker for a task's tags: a field that finds an existing tag or makes a new one (Enter), and the tags known in the workspace to switch on and off.
 * Based on planneer@a73f6b2:frontend/src/components/ui/InlineTagInput.tsx and TagPickerMenu.tsx
 *
 * A task keeps its tags in one comma-joined string, so this works on a list of tags and the caller joins them.
 * Used by: the Tags property of the task form and detail pane.
 */
import { useId, useMemo, useState } from 'react';
import { Check, Plus } from '@/items/icons/lucide';
import { TagBadge } from '@/items/ui/TagBadge';

interface TagsPanelProps {
  /** The task's tags. */
  tags: readonly string[];
  /** Every tag known to suggest. */
  known: readonly string[];
  onChange: (tags: string[]) => void;
}

export function TagsPanel({ tags, known, onChange }: TagsPanelProps) {
  const [query, setQuery] = useState('');
  const inputId = useId();
  const typed = query.trim().toLowerCase();

  const suggestions = useMemo(() => {
    const all = new Set([...known, ...tags]);
    return [...all].filter((tag) => tag.toLowerCase().includes(typed)).sort((a, b) => a.localeCompare(b));
  }, [known, tags, typed]);
  const exists = suggestions.some((tag) => tag.toLowerCase() === typed);

  const toggle = (tag: string) => onChange(tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag]);
  const add = (raw: string) => {
    const tag = raw.trim().toLowerCase().replace(/,/g, '');
    if (tag && !tags.includes(tag)) onChange([...tags, tag]);
    setQuery('');
  };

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
          if (event.key === 'Enter' && typed) {
            event.preventDefault();
            add(exists ? (suggestions.find((tag) => tag.toLowerCase() === typed) ?? typed) : typed);
          }
        }}
        className="h-9 w-full rounded-[var(--radius-tree)] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      />
      <ul aria-label="Tags" className="flex max-h-[220px] flex-col overflow-y-auto">
        {/* What Enter will do comes first, so a name that does not exist yet is plainly a new tag. */}
        {typed && !exists ? (
          <li>
            <button
              type="button"
              onClick={() => add(typed)}
              className="flex h-9 w-full items-center gap-2.5 rounded-[var(--radius-tree)] px-2.5 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <Plus className="h-4 w-4 text-[var(--coral)]" strokeWidth={1.8} aria-hidden="true" />
              <span className="truncate">Create tag “{typed}”</span>
            </button>
          </li>
        ) : null}
        {suggestions.map((tag) => {
          const on = tags.includes(tag);
          return (
            <li key={tag}>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                onClick={() => toggle(tag)}
                className="flex h-9 w-full items-center gap-2.5 rounded-[var(--radius-tree)] px-2.5 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              >
                <span className="flex min-w-0 flex-1"><TagBadge tag={tag} /></span>
                {on ? <Check className="h-4 w-4 flex-shrink-0 text-[var(--coral)]" strokeWidth={1.8} aria-hidden="true" /> : null}
              </button>
            </li>
          );
        })}
        {suggestions.length === 0 && !typed ? <li className="px-2.5 py-3 text-sm text-[var(--ink-2)]">No tags yet. Type one and press Enter.</li> : null}
      </ul>
    </div>
  );
}
