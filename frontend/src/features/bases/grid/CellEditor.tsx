/**
 * @file CellEditor.tsx
 * @description The editors of a cell: a text field for typed types (Enter, Tab or blur commits, Escape cancels, a typed character replaces the content and then an arrow commits too), a date panel (start, End date, end), a searchable option picker for select, status and multi-select with create-on-type, the member picker, the record picker and the link menu.
 * Used by: the grid and the expand panel.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check } from '@/items/icons/lucide';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { TagBadge } from '@/items/ui/TagBadge';
import { toHue } from '@frameer/lib/hues';
import { buildDate, cellText, dateParts, optionsOf, parseCellText } from '@/items/bases/format';
import type { BaseRow, CellValue, FieldDef } from '@/items/bases/types';
import { DateRangeFields } from '../fields/DateRangeFields';
import { RelationPicker } from '../fields/RelationPicker';
import { usePickedCommit } from '../fields/usePickedCommit';
import { MemberPicker } from '../fields/MemberCells';
import { LinkEditor } from './LinkCells';

interface EditorProps {
  field: FieldDef;
  value: CellValue;
  /** A typed character that opened the editor: it replaces the content. */
  seed?: string;
  /** Writes the new value (null clears). */
  onCommit: (value: CellValue) => void;
  onCancel: () => void;
  /** The row being edited (page and item cells create and link pages for it). */
  row?: BaseRow;
  /** Adds a select option by name and returns its id. */
  onCreateOption?: (name: string) => string;
}

const INPUT = 'h-full w-full min-w-0 bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] outline-none';

/**
 * Commits an editor that goes away without finishing: a click on another cell unmounts it before its input blurs, so
 * without this the typed value would be lost. `finish` runs with `true` once on unmount; an
 * editor that already finished (Enter, Escape, blur) ignores it through its own `done` flag.
 */
function useCommitOnUnmount(finish: (commit: boolean) => void): void {
  const latest = useRef(finish);
  useEffect(() => {
    latest.current = finish;
  });
  useEffect(() => () => latest.current(true), []);
}

/** The typed editor: text, long text, number, url, email, phone, rating and progress. */
function TextEditor({ field, value, seed, onCommit, onCancel }: EditorProps) {
  const original = field.type === 'number' && typeof value === 'number' ? String(value) : cellText(field, value);
  const [text, setText] = useState(seed ?? original);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (seed === undefined) el.select();
    else el.setSelectionRange(seed.length, seed.length);
    // Focus once when the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (!commit) return onCancel();
    // Nothing changed, nothing to write. Compared with the cell, not the seed: a value typed with one key is the seed.
    if (text === original) return onCancel();
    const parsed = parseCellText(field, text);
    if (parsed.ok) onCommit(parsed.value);
    else onCancel(); // text that does not fit the field is dropped
  };
  useCommitOnUnmount(finish);
  const common = {
    ref,
    value: text,
    'aria-label': field.name,
    className: INPUT,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
    onBlur: () => finish(true),
  };
  if (field.type === 'longText') {
    return (
      <textarea
        {...common}
        rows={3}
        onKeyDown={(e) => {
          if (e.key === 'Escape') finish(false);
          else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            finish(true);
          }
          e.stopPropagation();
        }}
        className={`${INPUT} absolute left-0 top-0 z-10 min-h-[88px] resize-none rounded-md border border-[var(--coral)] py-1 shadow-[var(--shadow-float)]`}
      />
    );
  }
  return (
    <input
      {...common}
      type="text"
      inputMode={field.type === 'number' || field.type === 'progress' || field.type === 'rating' ? 'decimal' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          finish(false);
        } else if (e.key === 'Enter' || e.key === 'Tab') {
          finish(true); // the grid moves the selection on the same key
        } else if (seed !== undefined && e.key.startsWith('Arrow') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
          // Opened by typing, the editor is a spreadsheet's entry: an arrow saves and the grid steps on (prevented, so the
          // grid can tell it from an arrow that moves the caret in an editor opened with Enter, F2 or a double click).
          e.preventDefault();
          finish(true);
        }
      }}
    />
  );
}

/** The cell value as the editor compares it: both ends cut to the field's precision, so an untouched cell is not a change. */
function normalDate(field: FieldDef, value: CellValue): string {
  const { start, end } = dateParts(value);
  return JSON.stringify(buildDate(field, start, end));
}

/**
 * The date editor: a small panel on the cell with the start, the End date checkbox and the end. Enter, a click outside
 * and focus leaving the panel save; Escape cancels; a click on another cell unmounts it, which saves too. Nothing
 * changed is a cancel, not a write.
 */
function DateEditor({ field, value, onCommit, onCancel }: EditorProps) {
  const [draft, setDraft] = useState<CellValue>(() => {
    const { start, end } = dateParts(value);
    return buildDate(field, start, end);
  });
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  useEffect(() => {
    if (holder.current) setAnchor(anchorOf(holder.current));
  }, []);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit && JSON.stringify(draft) !== normalDate(field, value)) onCommit(draft);
    else onCancel();
  };
  useCommitOnUnmount(finish);
  return (
    <div ref={holder} className="h-full w-full">
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => finish(true)} onEscape={() => finish(false)} label={`${field.name} date`} className="w-60 p-2">
          <div
            onBlur={(e) => {
              // Focus moves between the inputs; only leaving the panel saves.
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) finish(true);
            }}
            onMouseDown={(e) => {
              // A press on the panel's padding or a label must not blur the inputs (that would save).
              const target = e.target as HTMLElement;
              if (!(target instanceof HTMLInputElement) || target.type === 'checkbox') e.preventDefault();
            }}
            onKeyDown={(e) => {
              // Tab walks the panel's controls; the grid must not step to the next cell.
              if (e.key === 'Tab') e.stopPropagation();
              else if (e.key === 'Enter') finish(true);
            }}
          >
            <DateRangeFields field={field} value={draft} onChange={setDraft} />
          </div>
        </FloatingPanel>
      ) : null}
    </div>
  );
}

/** The option picker: a search field over the field's options, a check by those chosen, and "Create" for a new name. */
function OptionPicker({ field, value, onCommit, onCancel, onCreateOption, seed }: EditorProps) {
  const multi = field.type === 'multiSelect';
  const options = optionsOf(field);
  const [query, setQuery] = useState(seed ?? '');
  const [chosen, setChosen] = useState<string[]>(multi ? (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []) : typeof value === 'string' && value !== '' ? [value] : []);
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (holder.current) setAnchor(anchorOf(holder.current));
  }, []);
  const shown = useMemo(() => options.filter((o) => o.name.toLowerCase().includes(query.trim().toLowerCase())), [options, query]);
  const canCreate = onCreateOption !== undefined && query.trim() !== '' && !options.some((o) => o.name.toLowerCase() === query.trim().toLowerCase());

  const pick = (id: string) => {
    if (!multi) return onCommit(id === chosen[0] ? null : id);
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  };
  const create = () => {
    const id = onCreateOption?.(query.trim());
    if (id) pick(id);
    setQuery('');
  };
  const save = usePickedCommit(chosen, multi, (ids) => (ids.length > 0 ? ids : null), onCommit, onCancel);
  const close = () => (multi ? save() : onCancel());

  return (
    <div ref={holder} className="h-full w-full">
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={close} label={`${field.name} options`} className="w-60 p-1.5" autoFocus={false}>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (shown[0] && !canCreate) pick(shown[0].id);
                else if (canCreate) create();
                else close();
              }
              e.stopPropagation();
              if (e.key === 'Escape') close();
            }}
            placeholder={`Find or create an option`}
            aria-label="Search options"
            className="mb-1 h-8 w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] outline-none focus:border-[var(--focus-ring)]"
          />
          <ul role="listbox" aria-label="Options" aria-multiselectable={multi} className="max-h-60 overflow-y-auto">
            {shown.map((o) => (
              <li key={o.id}>
                <button type="button" role="option" aria-selected={chosen.includes(o.id)} onClick={() => pick(o.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-[var(--hover)]">
                  <span className="flex h-4 w-4 items-center justify-center">{chosen.includes(o.id) ? <Check className="h-3.5 w-3.5 text-[var(--coral)]" aria-hidden="true" /> : null}</span>
                  <TagBadge tag={o.name} hue={toHue(o.color) ?? undefined} />
                </button>
              </li>
            ))}
            {canCreate ? (
              <li>
                <button type="button" onClick={create} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
                  Create <TagBadge tag={query.trim()} />
                </button>
              </li>
            ) : null}
            {shown.length === 0 && !canCreate ? <li className="px-2 py-1 text-xs text-[var(--ink-2)]">No options yet. Type a name to add one.</li> : null}
          </ul>
        </FloatingPanel>
      ) : null}
    </div>
  );
}

export function CellEditor(props: EditorProps) {
  switch (props.field.type) {
    case 'date':
      return <DateEditor {...props} />;
    case 'select':
    case 'status':
    case 'multiSelect':
      return <OptionPicker {...props} />;
    case 'relation':
      return <RelationPicker field={props.field} value={props.value} onCommit={props.onCommit} onCancel={props.onCancel} />;
    case 'member':
      return <MemberPicker field={props.field} value={props.value} onCommit={props.onCommit} onCancel={props.onCancel} />;
    case 'page':
    case 'item':
      return props.row ? <LinkEditor field={props.field} value={props.value} row={props.row} onCommit={props.onCommit} onCancel={props.onCancel} /> : null;
    default:
      return <TextEditor {...props} />;
  }
}
