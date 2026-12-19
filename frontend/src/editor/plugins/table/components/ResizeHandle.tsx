/**
 * @file ResizeHandle.tsx
 * @description The edge of a column to drag for its width. The drag starts from the width the column is drawn at (a table that fills the text column draws its columns narrower or wider than their stored widths), and `onStart` is told first, with the cell.
 * Used by: ColumnEdge.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/components/ResizeHandle.tsx
 */
import type { MouseEvent as ReactMouseEvent } from 'react';

/** The drag lives in the mousedown closure, so no listener sees stale props mid-drag. */
const ResizeHandle = ({ onResize, tdWidth, onStart }: { onResize: (width: number) => void; tdWidth: number; onStart?: (cell: HTMLElement) => void }) => {
  const handleMouseDown = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const cell = e.currentTarget.closest<HTMLElement>('td, th');
    const startWidth = cell ? Math.round(cell.getBoundingClientRect().width) : tdWidth;
    if (cell) onStart?.(cell);
    const move = (event: MouseEvent) => onResize(Math.max(50, startWidth + event.clientX - startX));
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  };

  return (
    <div className="yoopta-table-resize-handle" contentEditable={false} onMouseDown={handleMouseDown}>
      <div className="yoopta-table-resize-handle-inner" />
    </div>
  );
};

export { ResizeHandle };
