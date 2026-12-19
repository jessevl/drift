/**
 * @file FindBar.tsx
 * @description The grid's find and replace bar (⌘F): a search field with "n of m", previous and next (Enter and Shift+Enter) that move the cell focus to the match, a choice of where to look (every field, or one), and Replace and Replace all for text cells (in one field or every text field), each one batch and one undo step. Find covers the rows that are loaded; in a base read in windows, "Search all rows" asks the server (the view's search) and the matches come into the loaded rows.
 * Used by: the grid.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from '@/items/icons/lucide';
import { Select } from '@frameer/components/ui';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { REPLACEABLE, replaceIn, stepMatch } from './find';
import type { CellPos } from './selection';
import type { RowActions } from './useRowActions';

const INPUT = 'h-8 min-w-0 flex-1 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] outline-none focus:border-[var(--focus-ring)]';
const BUTTON = 'flex h-8 items-center justify-center rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40';

interface Props {
  rows: BaseRow[];
  fields: FieldDef[];
  byId: Map<string, BaseRow>;
  actions: RowActions;
  readOnly: boolean;
  query: string;
  onQuery: (query: string) => void;
  /** The field searched, or '' for every field. */
  scope: string;
  onScope: (fieldId: string) => void;
  matches: CellPos[];
  focus: CellPos | null;
  onGo: (pos: CellPos) => void;
  onClose: () => void;
  /** Set for a base read in windows: searches every row on the server. */
  onSearchAll?: (query: string) => void;
}

export function FindBar({ rows, fields, byId, actions, readOnly, query, onQuery, scope, onScope, matches, focus, onGo, onClose, onSearchAll }: Props) {
  const [replacement, setReplacement] = useState('');
  const [replacing, setReplacing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const current = focus ? matches.findIndex((m) => m.row === focus.row && m.col === focus.col) : -1;
  const go = (direction: 1 | -1) => {
    const i = stepMatch(matches, focus, direction);
    const m = matches[i];
    if (m) onGo(m);
  };
  const textFields = fields.filter((f) => REPLACEABLE.has(f.type) && !f.readOnly);
  const replaceable = matches.filter((m) => fields[m.col] && REPLACEABLE.has(fields[m.col]?.type ?? ''));
  const replace = (all: boolean) => {
    const targets = all ? replaceable : replaceable.filter((m) => focus && m.row === focus.row && m.col === focus.col);
    const changes = replaceIn(rows, fields, targets, query, replacement);
    actions.setCells(changes, byId, all ? 'Replace all' : 'Replace');
    if (!all) go(1);
  };

  return (
    <div role="search" aria-label="Find in this view" data-testid="find-bar" className="flex flex-col gap-1.5 border-b border-[var(--line)] bg-[var(--paper-2)] px-3 py-2" onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div className="flex items-center gap-1.5">
        <input
          ref={input}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              go(e.shiftKey ? -1 : 1);
            }
          }}
          placeholder="Find in this view"
          aria-label="Find"
          className={INPUT}
        />
        <span role="status" aria-live="polite" className="min-w-[4.5rem] text-center text-xs text-[var(--ink-2)]" data-testid="find-count">
          {query.trim() === '' ? '' : matches.length === 0 ? 'No matches' : `${current >= 0 ? current + 1 : '–'} of ${matches.length}`}
        </span>
        <button type="button" aria-label="Previous match" className={BUTTON} disabled={matches.length === 0} onClick={() => go(-1)}>
          <ChevronUp className="h-4 w-4" aria-hidden="true" />
        </button>
        <button type="button" aria-label="Next match" className={BUTTON} disabled={matches.length === 0} onClick={() => go(1)}>
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>
        <Select aria-label="Look in" value={scope} onChange={(v) => onScope(v)} className="h-8 w-40 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]">
          <Select.Option value="">Every field</Select.Option>
          {fields.map((f) => (
            <Select.Option key={f.id} value={f.id}>
              {f.name}
            </Select.Option>
          ))}
        </Select>
        {!readOnly ? (
          <button type="button" aria-expanded={replacing} className={BUTTON} onClick={() => setReplacing((on) => !on)}>
            Replace…
          </button>
        ) : null}
        {onSearchAll && query.trim() !== '' ? (
          <button type="button" className={BUTTON} onClick={() => onSearchAll(query.trim())} data-testid="find-search-all">
            Search all rows
          </button>
        ) : null}
        <button type="button" aria-label="Close find" className={BUTTON} onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {replacing && !readOnly ? (
        <div className="flex items-center gap-1.5">
          <input value={replacement} onChange={(e) => setReplacement(e.target.value)} placeholder="Replace with" aria-label="Replace with" className={INPUT} />
          <button type="button" className={BUTTON} disabled={current < 0 || !replaceable.some((m) => m.row === focus?.row && m.col === focus?.col)} onClick={() => replace(false)}>
            Replace
          </button>
          <button type="button" className={BUTTON} disabled={replaceable.length === 0} onClick={() => replace(true)} data-testid="replace-all">
            Replace all
          </button>
          <span className="text-xs text-[var(--ink-2)]">{scope ? 'In this field' : `In ${textFields.length === 1 ? 'the text field' : `the ${textFields.length} text fields`}`}</span>
        </div>
      ) : null}
    </div>
  );
}
