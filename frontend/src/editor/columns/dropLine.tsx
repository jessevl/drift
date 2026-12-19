/**
 * @file dropLine.tsx
 * @description The line that shows where a dragged block would land (the gap of dropGap): a 3 px accent line across the editor
 * with a dot at each end. Editor-neutral.
 * Used by: page-editor's block drag.
 */
import { memo } from 'react';
import type { DropGap } from './dropGap';

const DOT = { position: 'absolute', top: '50%', width: 8, height: 8, borderRadius: '50%', backgroundColor: 'inherit', transform: 'translateY(-50%)' } as const;

/** The drop line at a gap (viewport coordinates). */
export const DropLine = memo(function DropLine({ gap }: { gap: Pick<DropGap, 'y' | 'left' | 'width'> }) {
  return (
    <div
      data-testid="block-drop-line"
      style={{ position: 'fixed', top: gap.y - 1.5, left: gap.left, width: gap.width, height: 3, borderRadius: 1.5, backgroundColor: 'var(--color-interactive-accent)', opacity: 0.85, pointerEvents: 'none', zIndex: 100 }}
    >
      <div style={{ ...DOT, left: -4 }} />
      <div style={{ ...DOT, right: -4 }} />
    </div>
  );
});
