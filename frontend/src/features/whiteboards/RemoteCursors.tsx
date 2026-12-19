/**
 * @file RemoteCursors.tsx
 * @description The other people's pointers on a board: an arrow in the person's color with their name in a pill beside it, drawn over the canvas from the shared presence layer. Positions are scene coordinates; they are placed through the view's scroll and zoom, and a cursor outside the view is not drawn.
 *
 * Excalidraw can draw collaborators itself, but with its own pastel pill; here the cursor wears the same hue as the person's avatar in the docked bar, and the name is white on it.
 * Used by: WhiteboardCanvas.
 */
import type { ViewValues } from './toolbar/toolbarState';

export interface BoardCursor {
  key: string;
  name: string;
  /** The pointer, in scene coordinates. */
  x: number;
  y: number;
  /** The cursor's color (see pointerColor). */
  color: string;
}

interface RemoteCursorsProps {
  cursors: readonly BoardCursor[];
  view: ViewValues;
  zoom: number;
}

export function RemoteCursors({ cursors, view, zoom }: RemoteCursorsProps) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[5] overflow-hidden">
      {cursors.map((cursor) => {
        const left = (cursor.x + view.scrollX) * zoom;
        const top = (cursor.y + view.scrollY) * zoom;
        if (left < 0 || top < 0 || left > view.width || top > view.height) return null;
        return (
          <div key={cursor.key} data-testid="remote-cursor" style={{ transform: `translate(${left}px, ${top}px)` }} className="absolute top-0 left-0 flex items-start gap-0.5 transition-transform duration-[120ms] ease-out motion-reduce:transition-none">
            <svg width="18" height="18" viewBox="0 0 24 24">
              <path d="M4 3l7 18 2.5-7.5L21 11z" fill={cursor.color} stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
            <span style={{ background: cursor.color }} className="mt-3.5 rounded-[var(--radius-pill)] px-2 py-0.5 text-[11.5px] leading-tight font-semibold text-white">
              {cursor.name}
            </span>
          </div>
        );
      })}
    </div>
  );
}
