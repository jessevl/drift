/**
 * @file MemberCells.tsx
 * @description The cells of member fields (and Created by, Last edited by): each person as an avatar and name from the workspace's people, and the member picker, a searchable list of the workspace's members with a check by those chosen, one or several by the field's "Allow several members" setting.
 * Used by: the grid cell, the cell editor, the expand panel and the form view.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from '@/items/icons/lucide';
import { Avatar } from '@/items/ui/Avatar';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import type { CellValue, FieldDef } from '@/items/bases/types';
import { usePickedCommit } from './usePickedCommit';
import { usePeopleStore } from '@/stores/peopleStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

/** The user ids of a member cell (one id or a list). */
function memberIds(value: CellValue): string[] {
  if (typeof value === 'string') return value === '' ? [] : [value];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
}

/** Loads the people of the open workspace, so names and the picker have them. */
function usePeople(): Record<string, string> {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const names = usePeopleStore((s) => s.names);
  useEffect(() => {
    if (workspace) void usePeopleStore.getState().load(workspace);
  }, [workspace]);
  return names;
}

/** Members as avatar and name; a person who is not (or no longer) in the workspace shows as "Former member". */
export function MemberChips({ value }: { value: CellValue }) {
  const names = usePeople();
  const ids = memberIds(value);
  if (ids.length === 0) return null;
  return (
    <span className="flex min-w-0 gap-2 overflow-hidden" data-testid="member-chips">
      {ids.map((id) => {
        const name = names[id];
        return (
          <span key={id} className="flex min-w-0 items-center gap-1.5">
            <Avatar userId={id} name={name ?? ''} size="sm" />
            <span className={`truncate ${name ? '' : 'italic text-[var(--ink-2)]'}`}>{name ?? 'Former member'}</span>
          </span>
        );
      })}
    </span>
  );
}

interface PickerProps {
  field: FieldDef;
  value: CellValue;
  onCommit: (value: CellValue) => void;
  onCancel: () => void;
}

/** The member picker, anchored where it is placed (a grid cell, a panel button). */
export function MemberPicker({ field, value, onCommit, onCancel }: PickerProps) {
  const names = usePeople();
  const multiple = field.config.multiple === true;
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string[]>(memberIds(value));
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (holder.current) setAnchor(anchorOf(holder.current));
  }, []);
  const people = useMemo(
    () =>
      Object.entries(names)
        .filter(([, name]) => name.toLowerCase().includes(query.trim().toLowerCase()))
        .sort((a, b) => a[1].localeCompare(b[1])),
    [names, query],
  );
  const result = (ids: string[]): CellValue => (ids.length === 0 ? null : multiple ? ids : (ids[0] ?? null));
  const pick = (id: string) => {
    if (!multiple) return onCommit(chosen[0] === id ? null : id);
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  };
  const save = usePickedCommit(chosen, multiple, result, onCommit, onCancel);
  const close = () => (multiple ? save() : onCancel());

  return (
    <div ref={holder} className="h-full w-full" onKeyDown={(e) => e.stopPropagation()}>
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={close} label={`${field.name}: choose ${multiple ? 'members' : 'a member'}`} className="w-64 p-1.5" autoFocus={false}>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const first = people[0];
                if (first) pick(first[0]);
                else close();
              }
              if (e.key === 'Escape') onCancel();
            }}
            placeholder="Find a member"
            aria-label="Search members"
            className="mb-1 h-8 w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] outline-none focus:border-[var(--focus-ring)]"
          />
          <ul role="listbox" aria-label="Members" aria-multiselectable={multiple} className="max-h-60 overflow-y-auto">
            {people.map(([id, name]) => (
              <li key={id}>
                <button type="button" role="option" aria-selected={chosen.includes(id)} onClick={() => pick(id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
                  <span className="flex h-4 w-4 items-center justify-center">{chosen.includes(id) ? <Check className="h-3.5 w-3.5 text-[var(--coral)]" aria-hidden="true" /> : null}</span>
                  <Avatar userId={id} name={name} size="sm" />
                  <span className="truncate">{name}</span>
                </button>
              </li>
            ))}
            {people.length === 0 ? <li className="px-2 py-1 text-xs text-[var(--ink-2)]">{Object.keys(names).length === 0 ? 'The members are loading…' : 'No member has that name.'}</li> : null}
          </ul>
          {chosen.length > 0 ? (
            <button type="button" onClick={() => onCommit(null)} className="mt-1 w-full rounded-md px-2 py-1 text-left text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)]">
              Clear
            </button>
          ) : null}
        </FloatingPanel>
      ) : null}
    </div>
  );
}
