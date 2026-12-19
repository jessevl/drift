/**
 * @file columnDropMark.tsx
 * @description The mark of a column drop while a block is dragged (columnDrop's indicator): a coral bar along the side of the block a
 * new column would open beside (faded red when its group already has the most columns), or a coral line where the block would go in a
 * column. Editor-neutral, viewport coordinates.
 * Used by: page-editor's BlockHandles.
 * Ported from planneer@a73f6b2:frontend/src/components/pages/SideDropIndicator.tsx (the indicator)
 */
import { memo } from 'react';
import type { IndicatorState } from './columnDrop';

export const ColumnDropMark = memo(function ColumnDropMark({ indicator }: { indicator: IndicatorState }) {
  return (
    <div
      data-testid="column-drop-mark"
      data-blocked={indicator.blocked || undefined}
      style={{
        position: 'fixed',
        top: indicator.top,
        left: indicator.left,
        width: indicator.width,
        height: indicator.type === 'horizontal' ? 3 : indicator.height,
        backgroundColor: indicator.blocked ? 'var(--color-danger)' : 'var(--coral)',
        borderRadius: indicator.type === 'horizontal' ? 1.5 : 3,
        zIndex: 9999,
        pointerEvents: 'none',
        opacity: indicator.blocked ? 0.4 : 0.85,
        transition: 'top 0.08s ease, left 0.08s ease',
      }}
    />
  );
});
