/**
 * @file arrange.ts
 * @description The geometry of Align and Distribute: how far each selected element moves so a selection lines up on an edge or centre, or is spread evenly. Pure functions on bounding boxes; `arrangeActions.ts` applies the result to the canvas.
 *
 * Elements are treated as upright boxes. Rotated elements line up by their unrotated box, which is how Excalidraw's own
 * align treats a single rotated element too when its box is the unit.
 * Used by: arrangeActions.
 */
export interface Box {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

export type Shift = { dx: number; dy: number };

/** The ids that move and by how much; boxes that already sit right are left out. */
export type Shifts = Map<string, Shift>;

function keepMoving(shifts: Shifts): Shifts {
  for (const [id, { dx, dy }] of shifts) if (dx === 0 && dy === 0) shifts.delete(id);
  return shifts;
}

/** Lines the boxes up on the left, centre, right, top, middle or bottom of their common bounds. */
export function alignShifts(boxes: readonly Box[], mode: AlignMode): Shifts {
  const shifts: Shifts = new Map();
  if (boxes.length < 2) return shifts;
  const left = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  for (const box of boxes) {
    let dx = 0;
    let dy = 0;
    if (mode === 'left') dx = left - box.x;
    else if (mode === 'right') dx = right - (box.x + box.width);
    else if (mode === 'centerX') dx = (left + right) / 2 - (box.x + box.width / 2);
    else if (mode === 'top') dy = top - box.y;
    else if (mode === 'bottom') dy = bottom - (box.y + box.height);
    else dy = (top + bottom) / 2 - (box.y + box.height / 2);
    shifts.set(box.id, { dx, dy });
  }
  return keepMoving(shifts);
}

/** Spreads three or more boxes so the gaps between them are equal; the outermost two stay where they are. */
export function distributeShifts(boxes: readonly Box[], axis: 'x' | 'y'): Shifts {
  const shifts: Shifts = new Map();
  if (boxes.length < 3) return shifts;
  const start = (b: Box) => (axis === 'x' ? b.x : b.y);
  const size = (b: Box) => (axis === 'x' ? b.width : b.height);
  const sorted = [...boxes].sort((a, b) => start(a) - start(b) || a.id.localeCompare(b.id));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return shifts;
  const span = start(last) + size(last) - start(first);
  const gap = (span - sorted.reduce((sum, b) => sum + size(b), 0)) / (sorted.length - 1);
  let cursor = start(first) + size(first) + gap;
  for (const box of sorted.slice(1, -1)) {
    const delta = cursor - start(box);
    shifts.set(box.id, axis === 'x' ? { dx: delta, dy: 0 } : { dx: 0, dy: delta });
    cursor += size(box) + gap;
  }
  return keepMoving(shifts);
}
