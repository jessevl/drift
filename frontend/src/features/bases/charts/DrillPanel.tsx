/**
 * @file DrillPanel.tsx
 * @description The drill-down side panel of a chart: the rows behind the clicked bar, slice or point (first 50, with the primary field and two more), a click opens the row, and "Save as grid view" turns the same filter into a grid view of the base.
 * Used by: the chart view and the dashboard view.
 */
import { useEffect, useState } from 'react';
import { X } from '@/items/icons/lucide';
import { queryRows, toBaseRow } from '@/api/baseRowsApi';
import { cellOf } from '@/items/bases/evaluate';
import { cellText } from '@/items/bases/format';
import { liveFields, type BaseDoc, type BaseRow, type FilterNode } from '@/items/bases/types';
import type { Drill } from './ChartPanel';

const LIMIT = 50;

interface Props {
  baseId: string;
  workspace: string;
  doc: BaseDoc;
  drill: Drill;
  onClose: () => void;
  onOpenRow: (rowId: string) => void;
  /** Absent when the base cannot be edited (a read-only embed). */
  onSaveView?: (filter: FilterNode, name: string) => void;
}

export function DrillPanel({ baseId, workspace, doc, drill, onClose, onOpenRow, onSaveView }: Props) {
  const [rows, setRows] = useState<BaseRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    queryRows(baseId, { filter: drill.filter, limit: LIMIT + 1 }).then(
      (page) => {
        if (!current) return;
        setMore(page.rows.length > LIMIT);
        setRows(page.rows.slice(0, LIMIT).map((r) => toBaseRow(r, workspace, baseId)));
      },
      (err: unknown) => current && setError(err instanceof Error ? err.message : 'The rows could not load.'),
    );
    return () => {
      current = false;
    };
  }, [baseId, workspace, drill.filter]);

  const primary = doc.fields[doc.primaryField];
  const others = liveFields(doc).filter((f) => f.id !== doc.primaryField).slice(0, 2);

  return (
    <aside aria-label={`Rows for ${drill.title}`} data-testid="drill-panel" className="flex w-[min(340px,100%)] flex-shrink-0 flex-col border-l border-[var(--line)] bg-[var(--paper)]">
      <header className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--ink)]">{drill.title}</h2>
        <button type="button" aria-label="Close the rows" onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)]">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>
      <div className="flex items-center gap-2 px-3 py-2 text-xs text-[var(--ink-2)]">
        <span data-testid="drill-count">{rows ? `${more ? `${LIMIT}+` : rows.length} rows` : 'Loading…'}</span>
        <span className="flex-1" />
        {onSaveView ? (
          <button type="button" data-testid="drill-save-view" onClick={() => onSaveView(drill.filter, drill.title)} className="rounded font-medium text-[var(--coral-ink)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            Save as grid view
          </button>
        ) : null}
      </div>
      {error ? <p role="alert" className="px-3 text-sm text-[var(--ink-2)]">{error}</p> : null}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {rows?.map((row) => (
          <li key={row.id}>
            <button type="button" data-testid="drill-row" onClick={() => onOpenRow(row.id)} className="flex w-full flex-col gap-0.5 border-t border-[var(--line)] px-3 py-2 text-left hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
              <span className="truncate text-[13px] font-medium text-[var(--ink)]">{primary ? cellText(primary, cellOf(row, primary)) || 'Untitled' : 'Untitled'}</span>
              <span className="truncate text-xs text-[var(--ink-2)]">{others.map((f) => cellText(f, cellOf(row, f))).filter((t) => t && t !== '—').join(' · ')}</span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
