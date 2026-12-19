/**
 * @file dropGap.ts
 * @description Where a dragged block would land between the blocks of a page: the gap nearest the pointer (above the first block,
 * between two, or below the last). Pure, on block rectangles, so any editor can use it.
 * Used by: page-editor's block drag, dropLine.
 */

export interface DropGap {
  /** The gap's place: 0 above the first block, n below the n-th (so the index a moved block takes among the others). */
  index: number;
  y: number;
  left: number;
  width: number;
}

/** The gap nearest `pointerY` among the blocks' rectangles (top to bottom), across `left` and `width`; null without blocks. */
export function nearestGap(rects: readonly Pick<DOMRect, 'top' | 'bottom'>[], pointerY: number, left: number, width: number): DropGap | null {
  const first = rects[0];
  const last = rects[rects.length - 1];
  if (!first || !last) return null;
  const gaps: DropGap[] = [{ index: 0, y: first.top, left, width }];
  rects.forEach((rect, i) => {
    const next = rects[i + 1];
    if (next) gaps.push({ index: i + 1, y: (rect.bottom + next.top) / 2, left, width });
  });
  gaps.push({ index: rects.length, y: last.bottom, left, width });
  let best = gaps[0] ?? null;
  for (const gap of gaps) if (best && Math.abs(pointerY - gap.y) < Math.abs(pointerY - best.y)) best = gap;
  return best;
}
