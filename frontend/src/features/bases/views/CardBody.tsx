/**
 * @file CardBody.tsx
 * @description The content of a card, shared by the kanban and the gallery: the row's primary field as the title (with the open-comment badge) and a few more fields with their labels. Which fields show is a per-view setting (`cardFields`); without one the first three visible fields are used.
 * Used by: the kanban and gallery views.
 */
import { keptText, shownValue } from '../shownValue';
import { cellText } from '@/items/bases/format';
import type { BaseDoc, BaseRow, FieldDef } from '@/items/bases/types';
import { CellView } from '../grid/Cell';
import { CommentBadge } from '../CommentBadge';

export function CardBody({ doc, row, fields }: { doc: BaseDoc; row: BaseRow; fields: FieldDef[] }) {
  const primary = doc.fields[doc.primaryField];
  const title = primary ? cellText(primary, shownValue(doc, row, primary)) : '';
  return (
    <>
      <span className="flex items-start gap-1.5">
        <span className="line-clamp-2 min-w-0 flex-1 text-[13px] font-medium text-[var(--ink)]">{title || 'Untitled'}</span>
        <CommentBadge rowId={row.id} />
      </span>
      {fields.map((f) => {
        const value = shownValue(doc, row, f);
        const kept = keptText(row, f);
        if (!kept && (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0))) return null;
        return (
          <span key={f.id} className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--ink-2)]">
            <span className="sr-only">{f.name}</span>
            <span className="min-w-0 flex-1 truncate text-[var(--ink)]">
              <CellView field={f} value={value} kept={kept} />
            </span>
          </span>
        );
      })}
    </>
  );
}
