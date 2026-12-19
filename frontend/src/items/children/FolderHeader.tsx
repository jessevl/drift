/**
 * @file FolderHeader.tsx
 * @description The head of a folder's listing: its name as the page heading, a one-line description anyone can edit in place (kept in the folder's view settings, so it follows the folder), the workspace's people as overlapping avatars. The display switch (List, Grid, Visual) lives in the docked bar.
 *
 * The description is plain text of at most MAX_DESCRIPTION characters: Enter saves, Escape cancels, leaving the field saves.
 * Used by: ChildrenView (drive folders and the bare drive root, not page folders or Home).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil } from '@/items/icons/lucide';
import { AvatarStack } from '@/items/ui/AvatarStack';
import { MAX_DESCRIPTION } from '@/items/viewSettings';
import { usePeopleStore } from '@/stores/peopleStore';

function Description({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const start = () => {
    done.current = false;
    setDraft(value);
    setEditing(true);
  };
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const next = draft.trim();
    if (save && next !== value) onSave(next);
  };

  if (editing) {
    return (
      <input
        ref={input}
        value={draft}
        maxLength={MAX_DESCRIPTION}
        aria-label="Folder description"
        placeholder="Add a description"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') finish(true);
          else if (event.key === 'Escape') finish(false);
        }}
        className="h-8 w-full max-w-[640px] rounded-[var(--radius-tab)] border border-[var(--coral-line)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={start}
      aria-label={value ? 'Edit the folder description' : 'Add a description'}
      className="group/desc flex max-w-[640px] items-center gap-1.5 max-md:min-h-11 rounded-[var(--radius-tab)] text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
    >
      <span className="text-[var(--ink-2)]">{value || 'Add a description'}</span>
      <Pencil className="h-3.5 w-3.5 flex-shrink-0 text-[var(--ink-2)] opacity-0 transition-opacity duration-[var(--dur-quick)] group-hover/desc:opacity-100 group-focus-visible/desc:opacity-100" strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
}

interface FolderHeaderProps {
  name: string;
  description: string;
  onDescription: (description: string) => void;
}

export function FolderHeader({ name, description, onDescription }: FolderHeaderProps) {
  const names = usePeopleStore((s) => s.names);
  const people = useMemo(() => Object.entries(names).map(([user, personName]) => ({ user, name: personName })), [names]);

  return (
    <header className="flex flex-col gap-1.5 px-3.5 pt-2 md:px-[18px] md:pt-[18px]" data-testid="folder-header">
      {/* A phone shows the large title instead (see PhoneStageHeader); this one stays for screen readers. It sits directly in the header so its (absolutely placed) box adds no flex gap there. */}
      <h1 id="stage-title" className="min-w-0 truncate text-[28px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--ink)] max-md:sr-only">
        {name}
      </h1>
      {/* min-h-7: the people stack is 28 px tall and arrives after the first paint; the row keeps that height so nothing below moves. */}
      <div className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-2">
        <Description value={description} onSave={onDescription} />
        {people.length > 0 ? (
          <div className="ml-auto flex items-center gap-2 text-[12.5px] text-[var(--ink-2)]">
            <AvatarStack people={people} label="People in this workspace" />
            {people.length === 1 ? '1 person' : `${people.length} people`}
          </div>
        ) : null}
      </div>
    </header>
  );
}
