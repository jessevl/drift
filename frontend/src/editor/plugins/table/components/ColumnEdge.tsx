/**
 * @file ColumnEdge.tsx
 * @description The controls a column keeps in its first-row cell: a menu button (insert, move, align, color, delete) and the edge to drag for the column's width. Nothing about the table sits outside its rows.
 * Used by: TableCell (first row only).
 */
import { ChevronDown } from '@/items/icons/lucide';

import { ResizeHandle } from './ResizeHandle';

type Props = { columnIndex: number; width: number; onOpenMenu: (anchor: HTMLElement) => void; onResize: (width: number) => void; onResizeStart?: (cell: HTMLElement) => void };

export function ColumnEdge({ columnIndex, width, onOpenMenu, onResize, onResizeStart }: Props) {
  return (
    <>
      <button
        type="button"
        contentEditable={false}
        className="yoopta-table-column-menu-button"
        aria-label={`Column ${columnIndex + 1} options`}
        title="Column options"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          onOpenMenu(e.currentTarget);
        }}
      >
        <ChevronDown className="w-3.5 h-3.5" />
      </button>
      <ResizeHandle onResize={onResize} tdWidth={width} onStart={onResizeStart} />
    </>
  );
}
