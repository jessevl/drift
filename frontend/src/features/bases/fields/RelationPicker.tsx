/**
 * @file RelationPicker.tsx
 * @description The record picker of a relation cell: a searchable list of the related base's rows (title from its primary field), the chosen rows checked at the top, and "Create" for a new related row from the typed text. A single-row link closes after one pick.
 * Used by: the grid's cell editor and the expand panel's relation field.
 */
import { useEffect, useRef, useState } from 'react';
import { Check } from '@/items/icons/lucide';
import { queryRows, sendRowBatch, toBaseRow } from '@/api/baseRowsApi';
import { cellOf } from '@/items/bases/evaluate';
import { cellText } from '@/items/bases/format';
import type { CellValue, FieldDef } from '@/items/bases/types';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { useBaseDocStore } from '@/stores/baseDocStore';
import { useRelatedRowsStore, useRelatedTitles } from '@/stores/relatedRowsStore';
import { usePickedCommit } from './usePickedCommit';

interface Hit {
  id: string;
  title: string;
}

interface Props {
  field: FieldDef;
  value: CellValue;
  /** Writes the new list of row ids (null clears). */
  onCommit: (value: CellValue) => void;
  onCancel: () => void;
}

function newRowId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

export function RelationPicker({ field, value, onCommit, onCancel }: Props) {
  const target = typeof field.config.target === 'string' ? field.config.target : '';
  const multiple = field.config.multiple !== false;
  const [chosen, setChosen] = useState<string[]>(Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [error, setError] = useState('');
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  const chosenTitles = useRelatedTitles(target, chosen);

  useEffect(() => {
    if (holder.current) setAnchor(anchorOf(holder.current));
  }, []);

  // Search the related base (a short pause after typing).
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      try {
        await useBaseDocStore.getState().ensure(target);
        const doc = useBaseDocStore.getState().docs[target];
        const primary = doc?.fields[doc.primaryField];
        const page = await queryRows(target, { search: query.trim() || undefined, limit: 20 });
        if (!live) return;
        const found = page.rows.map((r) => ({ id: r.id, title: primary ? cellText(primary, cellOf(toBaseRow(r, '', target), primary)) : '' }));
        found.forEach((h) => useRelatedRowsStore.getState().remember(target, h.id, h.title));
        setHits(found);
        setError('');
      } catch {
        if (live) setError('The related base could not be read.');
      }
    }, 180);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, target]);

  const save = usePickedCommit(chosen, multiple, (ids) => (ids.length > 0 ? ids : null), onCommit, onCancel);
  const finish = (ids: string[]) => save(ids);
  const toggle = (id: string) => {
    if (!multiple) return finish(chosen[0] === id ? [] : [id]);
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  };

  const create = async () => {
    const text = query.trim();
    if (!text) return;
    try {
      await useBaseDocStore.getState().ensure(target);
      const doc = useBaseDocStore.getState().docs[target];
      const id = newRowId();
      const cells = doc ? { [doc.primaryField]: { v: text, hlc: '' } } : {};
      await sendRowBatch(target, [{ op: 'create', id, order: '', cells }]);
      useRelatedRowsStore.getState().remember(target, id, text);
      setQuery('');
      toggle(id);
    } catch {
      setError('The row could not be created.');
    }
  };

  const unchosen = hits.filter((h) => !chosen.includes(h.id));
  return (
    <div ref={holder} className="h-full w-full">
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => (multiple ? finish(chosen) : onCancel())} label={`${field.name} rows`} className="w-72 p-1.5" autoFocus={false}>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') onCancel();
              if (e.key === 'Enter') {
                e.preventDefault();
                const first = unchosen[0];
                if (first) toggle(first.id);
                else if (query.trim()) void create();
                else finish(chosen);
              }
            }}
            placeholder="Find or create a row"
            aria-label="Search related rows"
            className="mb-1 h-8 w-full rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] outline-none focus:border-[var(--focus-ring)]"
          />
          <ul role="listbox" aria-label="Related rows" aria-multiselectable={multiple} className="max-h-60 overflow-y-auto">
            {chosen.map((id, i) => (
              <li key={id} role="presentation">
                <button type="button" role="option" aria-selected="true" onClick={() => toggle(id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
                  <Check className="h-3.5 w-3.5 flex-shrink-0 text-[var(--coral)]" aria-hidden="true" />
                  <span className="truncate">{chosenTitles[i]}</span>
                </button>
              </li>
            ))}
            {unchosen.map((h) => (
              <li key={h.id} role="presentation">
                <button type="button" role="option" aria-selected="false" onClick={() => toggle(h.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
                  <span className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                  <span className="truncate">{h.title || 'Untitled'}</span>
                </button>
              </li>
            ))}
            {query.trim() ? (
              <li role="presentation">
                <button type="button" onClick={() => void create()} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
                  Create “{query.trim()}”
                </button>
              </li>
            ) : null}
            {hits.length === 0 && chosen.length === 0 && !query.trim() && !error ? <li className="px-2 py-1 text-xs text-[var(--ink-2)]">The related base has no rows yet. Type a name to create one.</li> : null}
          </ul>
          {error ? (
            <p role="alert" className="px-2 py-1 text-xs text-[var(--color-danger-fg)]">
              {error}
            </p>
          ) : null}
          {multiple ? (
            <button type="button" onClick={() => finish(chosen)} className="mt-1 h-8 w-full rounded-md border border-[var(--line-2)] text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
              Done
            </button>
          ) : null}
        </FloatingPanel>
      ) : null}
    </div>
  );
}
