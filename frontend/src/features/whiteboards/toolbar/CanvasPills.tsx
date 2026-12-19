/**
 * @file CanvasPills.tsx
 * @description The small cards at the bottom of a board: Undo and Redo at the bottom left (above the status line), and at the bottom right the minimap (click or drag to move the view) above the zoom pill (zoom out, the level, zoom in, fit to content). The level resets the zoom to 100%.
 *
 * Used by: WhiteboardToolbar.
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Maximize, Minus, Plus, Redo2, Undo2 } from '@/items/icons/lucide';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { stepHistory } from './editElements';
import { minimapModel } from './minimapModel';
import { throughDarkFilter } from './palette';
import { IconButton } from './parts';
import { setZoom, stepZoom, zoomToFit } from './toolActions';
import type { ToolbarState } from './toolbarState';

const MAP_WIDTH = 180;
const MAP_HEIGHT = 110;
/** The minimap redraws at most this often while the board changes. */
const MAP_DELAY_MS = 120;

const PILL = 'pointer-events-auto flex items-center gap-0.5 rounded-[var(--radius-thumb)] border border-[var(--line-2)] bg-[var(--paper)] p-1 shadow-[var(--shadow-float)]';

/** The minimap of the board: small shapes of the drawing and an outline of what is on screen. */
function Minimap({ api, dark }: { api: ExcalidrawImperativeAPI; dark: boolean }) {
  const [scene, setScene] = useState<{ elements: readonly ExcalidrawElement[]; state: AppState }>(() => ({ elements: api.getSceneElements(), state: api.getAppState() }));
  const dragging = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = api.onChange(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        setScene({ elements: api.getSceneElements(), state: api.getAppState() });
      }, MAP_DELAY_MS);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [api]);

  const { state } = scene;
  const model = minimapModel(scene.elements, { scrollX: state.scrollX, scrollY: state.scrollY, width: state.width, height: state.height }, state.zoom.value, MAP_WIDTH, MAP_HEIGHT);
  // Stored colors are light-mode values; the canvas draws them through a filter in dark mode, so the map does too.
  const shown = (color: string) => (dark && /^#[0-9a-f]{6}$/i.test(color) ? throughDarkFilter(color) : color);

  const moveTo = (event: PointerEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const target = model.toScene(event.clientX - box.left, event.clientY - box.top);
    const current = api.getAppState();
    // Centre the view on the point.
    api.updateScene({ appState: { scrollX: -target.x + current.width / current.zoom.value / 2, scrollY: -target.y + current.height / current.zoom.value / 2 } as unknown as AppState });
  };

  return (
    <button
      type="button"
      aria-label="Minimap, click to move the view"
      data-testid="whiteboard-minimap"
      onPointerDown={(event) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        moveTo(event);
      }}
      onPointerMove={(event) => {
        if (dragging.current) moveTo(event);
      }}
      onPointerUp={() => {
        dragging.current = false;
      }}
      className="pointer-events-auto relative block cursor-pointer overflow-hidden rounded-[var(--radius-thumb)] border border-[var(--line-2)] bg-[var(--paper)] shadow-[var(--shadow-float)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      style={{ width: MAP_WIDTH, height: MAP_HEIGHT }}
    >
      <svg width={MAP_WIDTH} height={MAP_HEIGHT} aria-hidden="true">
        {model.items.map((item) =>
          item.ellipse ? (
            <ellipse key={item.id} cx={item.x + item.width / 2} cy={item.y + item.height / 2} rx={item.width / 2} ry={item.height / 2} fill={shown(item.color)} opacity={0.8} />
          ) : (
            <rect key={item.id} x={item.x} y={item.y} width={item.width} height={item.height} rx={2} fill={shown(item.color)} opacity={0.8} />
          ),
        )}
        <rect x={model.viewport.x} y={model.viewport.y} width={model.viewport.width} height={model.viewport.height} rx={4} fill="none" stroke="var(--coral)" strokeWidth={1.5} />
      </svg>
    </button>
  );
}

export function CanvasPills({ api, state, dark }: { api: ExcalidrawImperativeAPI; state: ToolbarState; dark: boolean }) {
  return (
    <>
      <div role="group" aria-label="History" className={`${PILL} absolute bottom-14 left-4 z-10`}>
        <IconButton icon={Undo2} label="Undo" shortcut="Ctrl+Z" onClick={(button) => stepHistory(button, 'undo')} />
        <IconButton icon={Redo2} label="Redo" shortcut="Ctrl+Shift+Z" onClick={(button) => stepHistory(button, 'redo')} />
      </div>
      <div className="pointer-events-none absolute right-4 bottom-4 z-10 flex flex-col items-end gap-2">
        <Minimap api={api} dark={dark} />
        <div role="group" aria-label="Zoom" className={PILL}>
          <IconButton icon={Minus} label="Zoom out" onClick={() => stepZoom(api, 'out')} />
          <button
            type="button"
            aria-label={`Zoom ${Math.round(state.zoom * 100)}%, reset to 100%`}
            title="Reset to 100%"
            onClick={() => setZoom(api, 1)}
            className="h-8 w-[52px] rounded-[var(--radius-tree)] text-center text-[13px] font-semibold text-[var(--ink)] tabular-nums hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          >
            {Math.round(state.zoom * 100)}%
          </button>
          <IconButton icon={Plus} label="Zoom in" onClick={() => stepZoom(api, 'in')} />
          <IconButton icon={Maximize} label="Fit to content" onClick={() => zoomToFit(api)} />
        </div>
      </div>
    </>
  );
}
