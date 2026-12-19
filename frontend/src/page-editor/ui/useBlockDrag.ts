/**
 * @file useBlockDrag.ts
 * @description Dragging blocks by their handle (desktop): a press that moves more than a few pixels becomes a drag of the run, the
 * dragged blocks fade, the drop line shows the gap between the other blocks nearest the pointer (dropGap), the page scrolls when the pointer nears its top or bottom edge, and letting go moves the run there as one Undo step
 * with its ids kept; a toggle goes with its body (toggleUnits). A press that does not move is a click (`onClick`: the block menu). Escape cancels a drag.
 * The drop target is a kind: a gap between the page's rows (a block, or a whole group of columns), or a drop into the columns
 * (beside a block, or into a column; columns/columnDrag) with its mark. Blocks dragged out of their group to a gap leave their
 * columns. A drop beside a block needs a move sideways: while the pointer stays in the lane of the grip it started on, a drag
 * straight down shows the drop line and does not make columns.
 * Used by: BlockHandles.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import { nearestGap, type DropGap } from '@/editor/columns/dropGap';
import { dropIntoColumns, columnTargetAt, leavingColumns, pageRows, blockElements, type ColumnTarget } from '../columns/columnDrag';
import { columnsOf } from '../columns/columnStore';
import { moveRunTo, runIds, type BlockRun } from './blockOps';
import { withBodies } from './toggleUnits';
import { blockSelectionOf } from './blockSelection';
import { pageOf } from './blockKeys';

/** Where a drag would drop: between two rows of the page, or into the columns. */
type DropTarget = { kind: 'gap'; gap: number; line: DropGap } | ({ kind: 'column' } & ColumnTarget);

const THRESHOLD = 4;
/** How far sideways from where the drag started the pointer goes before a drop beside a block is offered. */
const LANE = 16;
const DRAGGING = 'data-block-dragging';
/** How close to the scroll box's edge the pointer starts scrolling it, and how fast (px per frame at the edge). */
const EDGE = 48;
const SPEED = 14;

/**
 * The drop target under the pointer, for a run being dragged from `startX`: a drop into the columns there (beside a block only
 * once the pointer left the grip's lane), else the nearest gap among the rows that are not dragged.
 */
function targetAt(editor: Editor, page: HTMLElement, run: BlockRun, x: number, y: number, startX: number): DropTarget | null {
  const ids = runIds(editor, run);
  const column = columnTargetAt(editor, page, ids, x, y);
  if (column && (column.drop.type !== 'new-column' || Math.abs(x - startX) >= LANE)) return { kind: 'column', ...column };
  const rows = pageRows(editor, page, new Set(ids));
  const box = page.getBoundingClientRect();
  const line = nearestGap(rows.map((row) => row.element.getBoundingClientRect()), y, box.left, box.width);
  if (!line) return null;
  // The gap before a row, as a gap of the whole page: the place of its first block (under the last row: the page's end).
  return { kind: 'gap', gap: rows[line.index]?.first ?? editor.children.length, line };
}

export function useBlockDrag(editor: Editor) {
  const [gap, setGap] = useState<DropGap | null>(null);
  const [mark, setMark] = useState<ColumnTarget['mark'] | null>(null);
  const [dragging, setDragging] = useState(false);
  const cleanup = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanup.current?.(), []);

  const start = useCallback(
    (event: ReactPointerEvent<HTMLElement>, run: BlockRun, onClick: () => void) => {
      if (event.button !== 0 || event.pointerType === 'touch') return;
      const page = pageOf(editor);
      if (!page) return;
      event.preventDefault();
      // A toggle goes with its body (toggleUnits).
      const moved = withBodies(editor, run);
      const origin = { x: event.clientX, y: event.clientY };
      const handle = event.currentTarget;
      handle.setPointerCapture(event.pointerId);
      let target: DropTarget | null = null;
      let active = false;
      let pointerX = origin.x;
      let pointerY = origin.y;
      let frame = 0;
      const scroller = page.closest<HTMLElement>('[data-page-scroll]');

      const mark = (on: boolean) => {
        blockElements(page, editor).forEach((element, index) => {
          if (on && index >= moved.from && index <= moved.to) element.setAttribute(DRAGGING, 'true');
          else element.removeAttribute(DRAGGING);
        });
      };
      const update = () => {
        target = targetAt(editor, page, moved, pointerX, pointerY, origin.x);
        setGap(target?.kind === 'gap' ? target.line : null);
        setMark(target?.kind === 'column' ? target.mark : null);
      };
      // Near the scroll box's edge the page scrolls, and the line follows.
      const scroll = () => {
        frame = requestAnimationFrame(scroll);
        if (!scroller) return;
        const box = scroller.getBoundingClientRect();
        const by = pointerY < box.top + EDGE ? -SPEED * (1 - (pointerY - box.top) / EDGE) : pointerY > box.bottom - EDGE ? SPEED * (1 - (box.bottom - pointerY) / EDGE) : 0;
        if (by !== 0) {
          scroller.scrollTop += by;
          update();
        }
      };
      const onMove = (move: PointerEvent) => {
        pointerX = move.clientX;
        pointerY = move.clientY;
        if (!active && Math.hypot(move.clientX - origin.x, move.clientY - origin.y) < THRESHOLD) return;
        if (!active) {
          active = true;
          setDragging(true);
          mark(true);
          frame = requestAnimationFrame(scroll);
        }
        update();
      };
      const finish = (drop: boolean) => {
        cleanup.current?.();
        if (!drop) return;
        if (!active) return onClick();
        const store = blockSelectionOf(editor);
        const ends = store.ends();
        const ids = runIds(editor, moved);
        if (target?.kind === 'gap') {
          // Read before the move redraws the page.
          const leaving = leavingColumns(editor, page, ids, pointerX, pointerY);
          moveRunTo(editor, moved, target.gap);
          if (leaving) columnsOf(editor).removeFrom(leaving.ids, leaving.preferBefore);
        } else if (target?.kind === 'column') dropIntoColumns(editor, moved, target.drop);
        if (ends) store.select(ends.anchor, ends.focus);
        // The moved blocks stay selected with the focus in the page, so the keys (Undo, another move) act on them.
        ReactEditor.focus(editor as ReactEditor);
      };
      const onUp = () => finish(true);
      const onCancel = () => finish(false);
      const onKey = (key: KeyboardEvent) => {
        if (key.key !== 'Escape') return;
        key.preventDefault();
        key.stopPropagation();
        finish(false);
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
      cleanup.current = () => {
        cleanup.current = null;
        cancelAnimationFrame(frame);
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey, true);
        if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
        mark(false);
        setGap(null);
        setMark(null);
        setDragging(false);
      };
    },
    [editor],
  );

  return { start, gap, mark, dragging };
}
