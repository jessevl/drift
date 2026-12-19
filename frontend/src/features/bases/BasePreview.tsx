/**
 * @file BasePreview.tsx
 * @description The Preview tab of a base in the side panel: its view names and the first six rows, read-only.
 * Used by: the item preview slot of the `base` type.
 */
import { useEffect, useMemo, useState } from 'react';
import { queryRows, toBaseRow } from '@/api/baseRowsApi';
import { cellText } from '@/items/bases/format';
import { liveFields, type BaseRow } from '@/items/bases/types';
import { useBaseDoc } from '@/stores/baseDocStore';
import { useItemsStore } from '@/stores/itemsStore';
import { baseRowCount, rowCountLabel } from './rowCount';

const PREVIEW_ROWS = 6;
const PREVIEW_FIELDS = 3;

export function BasePreview({ itemId }: { itemId: string }) {
  const item = useItemsStore((s) => s.byId[itemId]);
  const doc = useBaseDoc(itemId);
  const [rows, setRows] = useState<BaseRow[]>([]);

  useEffect(() => {
    if (!item) return;
    let live = true;
    queryRows(itemId, { limit: PREVIEW_ROWS }).then(
      (page) => live && setRows(page.rows.map((r) => toBaseRow(r, item.workspace, itemId))),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [itemId, item]);

  const fields = useMemo(() => (doc ? liveFields(doc).slice(0, PREVIEW_FIELDS) : []), [doc]);
  if (!item || !doc) return null;
  const views = doc.viewOrder.map((id) => doc.views[id]).filter((v) => v !== undefined);
  return (
    <div data-testid="base-preview" className="flex flex-col gap-3 text-sm">
      <p className="text-xs text-[var(--ink-2)]">
        {rowCountLabel(baseRowCount(item))} · {views.map((v) => v.name).join(', ') || 'No views'}
      </p>
      <table className="w-full table-fixed border-collapse text-xs">
        <thead className="text-left text-[var(--ink-2)]">
          <tr>
            {fields.map((field) => (
              <th key={field.id} scope="col" className="truncate border-b border-[var(--line)] py-1 pr-2 font-medium">
                {field.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {fields.map((field) => (
                <td key={field.id} className="truncate border-b border-[var(--line)] py-1 pr-2 text-[var(--ink)]">
                  {cellText(field, row.data[field.id])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
