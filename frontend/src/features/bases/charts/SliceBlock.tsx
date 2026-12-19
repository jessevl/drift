/**
 * @file SliceBlock.tsx
 * @description The grid-slice block of a dashboard: the first rows of one of the base's views (its filter, sort and visible fields), read-only, narrowed by the dashboard's filter bar when the block opts in. Clicking a row opens it. The view and the row count (5 to 50) are chosen in the block's footer.
 * Used by: the dashboard view.
 */
import { useMemo } from 'react';
import { Table2 } from '@/items/icons/lucide';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { rowCountLabel, baseRowCount } from '../rowCount';
import { cellText } from '@/items/bases/format';
import { activeFilter } from '@/items/bases/evaluate';
import type { BaseDoc, FieldDef, FilterNode } from '@/items/bases/types';
import { useItemsStore } from '@/stores/itemsStore';
import { useBaseRows } from '@/stores/useBaseRows';
import { viewFieldIds } from '../docOps';
import { CellView } from '../grid/Cell';
import { shownValue } from '../shownValue';
import type { DashboardBlock } from './dashboardBlocks';

const MAX_COLUMNS = 5;

interface Props {
  baseId: string;
  doc: BaseDoc;
  block: DashboardBlock;
  /** The dashboard's filter bar, already `undefined` when the block does not opt in. */
  barFilter: FilterNode | undefined;
  height: number;
  onOpenRow: (rowId: string) => void;
}

export function SliceBlock({ baseId, doc, block, barFilter, height, onOpenRow }: Props) {
  const item = useItemsStore((s) => s.byId[baseId]);
  const view = block.viewId ? doc.views[block.viewId] : undefined;
  const limit = block.limit ?? 10;
  const request = useMemo(() => {
    const filters = [view?.filter, barFilter ? activeFilter(barFilter, doc) : undefined].filter((f): f is FilterNode => f !== undefined);
    return { viewId: view?.id ?? '', filter: { all: filters }, sorts: view?.sorts, search: '' };
  }, [view, barFilter, doc]);
  const source = useBaseRows(baseId, item?.workspace, baseRowCount(item), request);
  const fields = useMemo<FieldDef[]>(() => (view ? viewFieldIds(doc, view).flatMap((id) => (doc.fields[id] ? [doc.fields[id]] : [])).slice(0, MAX_COLUMNS) : []), [doc, view]);

  if (!view) {
    return (
      <EmptyState kind="search" testId="slice-empty">
        Pick a view in the block's footer.
      </EmptyState>
    );
  }
  const rows = source.rows.slice(0, limit);
  return (
    <div className="flex min-h-0 flex-col" data-testid="slice-block">
      <div className="flex items-center gap-1.5 pb-1.5">
        <Table2 className="h-4 w-4 text-[var(--ink-2)]" aria-hidden="true" />
        <h3 className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--ink)]">{view.name}</h3>
        <span className="text-xs text-[var(--ink-2)]" data-testid="slice-count">
          {source.status === 'ready' ? `${rows.length} of ${rowCountLabel(source.total, source.capped)}` : ''}
        </span>
      </div>
      <div className="overflow-auto rounded-md border border-[var(--line)]" style={{ maxHeight: height }}>
        <table className="w-full border-collapse text-[13px]">
          <caption className="sr-only">{`First rows of ${view.name}`}</caption>
          <thead className="sticky top-0 bg-[var(--paper-2)]">
            <tr className="text-left text-[var(--ink-2)]">
              {fields.map((f) => (
                <th key={f.id} scope="col" className="border-b border-[var(--line)] px-2 py-1.5 font-medium">
                  {f.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-[var(--hover)]" data-testid="slice-row">
                {fields.map((f, i) => {
                  const value = shownValue(doc, r, f);
                  return (
                    <td key={f.id} className="max-w-[220px] truncate border-b border-[var(--line)] px-2 py-1.5 text-[var(--ink)]">
                      {i === 0 ? (
                        <button type="button" onClick={() => onOpenRow(r.id)} aria-label={`Open ${cellText(f, value) || 'untitled row'}`} className="max-w-full truncate rounded text-left hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
                          {cellText(f, value) || 'Untitled'}
                        </button>
                      ) : (
                        <CellView field={f} value={value} />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {source.status === 'ready' && rows.length === 0 ? <p className="p-3 text-[13px] text-[var(--ink-2)]">No rows match.</p> : null}
        {source.status === 'loading' ? <p className="p-3 text-[13px] text-[var(--ink-2)]">Loading rows…</p> : null}
      </div>
    </div>
  );
}
