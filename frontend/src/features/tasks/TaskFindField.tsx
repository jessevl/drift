/**
 * @file TaskFindField.tsx
 * @description The find field of the Tasks views, in the docked bar: the visible tasks are filtered by the words as they are typed, Escape clears (and leaves the field), and the words go when the view does. `compact` (the phone, which has no bar) is a 44 px Find button at the end of the quick-add row that opens the field over that row, with Close.
 * Used by: the Tasks view tools (TaskViewTools).
 */
import { useEffect, useRef, useState } from 'react';
import { Search, X } from '@/items/icons/lucide';
import { useTaskFindStore } from '@/stores/taskFindStore';

export function TaskFindField({ compact = false }: { compact?: boolean }) {
  const query = useTaskFindStore((s) => s.query);
  const setQuery = useTaskFindStore((s) => s.setQuery);
  const input = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState(false);
  // Looking for something is for this view and this visit: leaving the view puts the list back whole.
  useEffect(() => () => useTaskFindStore.getState().setQuery(''), []);
  if (compact) return <CompactFind open={opened || query !== ''} onOpen={() => setOpened(true)} onClose={() => { setQuery(''); setOpened(false); }} />;
  return (
    <div className="flex h-9 min-w-[9rem] max-w-[14rem] flex-shrink-0 items-center gap-1.5 rounded-full border border-[var(--line-2)] px-3 focus-within:border-[var(--focus-ring)] md:flex-1">
      <Search className="h-3.5 w-3.5 flex-shrink-0 text-[var(--ink-3)]" strokeWidth={1.8} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        data-testid="task-find"
        aria-label="Find a task"
        placeholder="Find"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          // Escape clears the words first; an empty field gives the keyboard back to the list.
          if (query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery('');
          } else input.current?.blur();
        }}
        className="min-w-0 flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] [&::-webkit-search-cancel-button]:hidden"
      />
      {query ? (
        <button type="button" aria-label="Clear find" onClick={() => { setQuery(''); input.current?.focus(); }} className="flex h-5 w-5 items-center justify-center rounded-full text-[var(--ink-3)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          <X className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/** The phone's Find: a 44 px button; open, the field lies over the quick-add row (the row is `relative`), with a 44 px Close. */
function CompactFind({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  const query = useTaskFindStore((s) => s.query);
  const setQuery = useTaskFindStore((s) => s.setQuery);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // The field opens because the person asked for it, so it takes the keyboard at once.
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  const close = () => {
    onClose();
    // The button comes back where the field was; the keyboard goes back to it.
    requestAnimationFrame(() => button.current?.focus());
  };
  if (!open) {
    return (
      <button ref={button} type="button" aria-label="Find a task" title="Find a task" onClick={onOpen} className="flex h-11 w-11 flex-none items-center justify-center rounded-[var(--radius-tab)] border border-[var(--line-2)] text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        <Search className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </button>
    );
  }
  return (
    <div className="absolute inset-0 z-[1] flex items-center gap-1.5 rounded-[var(--radius-tab)] border border-[var(--coral-line)] bg-[var(--paper)] pl-3">
      <Search className="h-4 w-4 flex-shrink-0 text-[var(--ink-3)]" strokeWidth={1.8} aria-hidden="true" />
      <input
        type="search"
        data-testid="task-find"
        aria-label="Find a task"
        placeholder="Find in today’s tasks"
        ref={field}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          if (query) setQuery('');
          else close();
        }}
        className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] [&::-webkit-search-cancel-button]:hidden"
      />
      <button type="button" aria-label="Close find" onClick={close} className="flex h-11 w-11 flex-none items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </div>
  );
}
