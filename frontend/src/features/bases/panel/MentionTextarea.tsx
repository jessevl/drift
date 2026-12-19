/**
 * @file MentionTextarea.tsx
 * @description A textarea where typing "@" offers the workspace's members (and, for comments, pages) in a small list under it: the arrows move, Enter or Tab picks, Esc closes. A comment inserts a token (`@[Name](user:<id>)`, `@[Title](item:<id>)`); a long text inserts plain "@Name".
 * Used by: the record panel's comment box and long-text fields.
 */
import { useId, useMemo, useRef, useState } from 'react';
import { insertMention, mentionQuery, mentionToken } from '@/items/bases/mentions';
import { baseName } from '@/items/registry';
import { usePeopleStore } from '@/stores/peopleStore';
import { useItemsStore } from '@/stores/itemsStore';
import { isVisible } from '@/stores/selectors/tree';
import { CONTROL } from '../fields/controls';

interface Choice {
  kind: 'user' | 'item';
  id: string;
  name: string;
}

const MAX_CHOICES = 6;

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
  /** Comments insert tokens and offer pages too; long text inserts "@Name" and offers members only. */
  tokens: boolean;
  placeholder?: string;
  rows?: number;
  onBlur?: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
}

export function MentionTextarea({ value, onChange, label, tokens, placeholder, rows = 3, onBlur, onKeyDown }: Props) {
  const names = usePeopleStore((s) => s.names);
  const byId = useItemsStore((s) => s.byId);
  const area = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [closed, setClosed] = useState(false);
  const typing = closed ? null : mentionQuery(value, caret);

  const choices = useMemo<Choice[]>(() => {
    if (!typing) return [];
    const q = typing.query.toLowerCase();
    const people = Object.entries(names)
      .filter(([, name]) => name.toLowerCase().includes(q))
      .map(([id, name]): Choice => ({ kind: 'user', id, name }));
    const pages = tokens
      ? Object.values(byId)
          .filter((item) => item.type === 'page' && isVisible(item) && baseName(item).toLowerCase().includes(q))
          .slice(0, MAX_CHOICES)
          .map((item): Choice => ({ kind: 'item', id: item.id, name: baseName(item) }))
      : [];
    return [...people, ...pages].slice(0, MAX_CHOICES);
  }, [typing, names, byId, tokens]);
  const open = typing !== null && choices.length > 0;
  const selected = Math.min(active, Math.max(choices.length - 1, 0));

  const pick = (choice: Choice) => {
    if (!typing) return;
    const inserted = tokens ? mentionToken(choice.kind, choice.id, choice.name) : `@${choice.name}`;
    const next = insertMention(value, typing.start, caret, inserted);
    onChange(next.text);
    setCaret(next.caret);
    setActive(0);
    requestAnimationFrame(() => area.current?.setSelectionRange(next.caret, next.caret));
  };

  return (
    <div className="relative">
      <textarea
        ref={area}
        aria-label={label}
        rows={rows}
        value={value}
        placeholder={placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${listId}-${selected}` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
          setClosed(false);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (open) {
            const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
            if (step !== 0) {
              event.preventDefault();
              setActive((selected + step + choices.length) % choices.length);
              return;
            }
            const choice = choices[selected];
            if ((event.key === 'Enter' || event.key === 'Tab') && choice) {
              event.preventDefault();
              pick(choice);
              return;
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setClosed(true);
              return;
            }
          }
          onKeyDown?.(event);
        }}
        className={`${CONTROL} py-1`}
      />
      {open ? (
        <ul id={listId} role="listbox" aria-label="Mention" className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-[11px] border border-[var(--line)] bg-[var(--paper)] py-1 shadow-[var(--shadow-float)]">
          {choices.map((choice, index) => (
            <li
              key={`${choice.kind}:${choice.id}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === selected}
              onMouseDown={(event) => {
                event.preventDefault(); // keep the focus in the textarea
                pick(choice);
              }}
              className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] ${index === selected ? 'bg-[var(--hover)] text-[var(--ink)]' : 'text-[var(--ink)]'}`}
            >
              <span className="min-w-0 flex-1 truncate">{choice.name}</span>
              <span className="text-xs text-[var(--ink-2)]">{choice.kind === 'user' ? 'Member' : 'Page'}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
