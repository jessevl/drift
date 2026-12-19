/**
 * @file toolActions.ts
 * @description What the toolbar's tool and view buttons do to the canvas through Excalidraw's imperative API: select a tool (with its arrow type), set the zoom around the view's centre, zoom to the selection or the drawing, and hand keyboard focus back to the canvas.
 * Used by: the toolbar groups and the phone dock.
 */
import type { AppState, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import type { ToolDef } from './toolModel';
import { zoomAroundCenter } from './zoom';

/** Excalidraw's own zoom limits (10% to 3000%). */
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 30;

/** Selects a tool; the arrow entries also set how the next arrow is drawn. */
export function selectTool(api: ExcalidrawImperativeAPI, def: ToolDef): void {
  // The partial app state is Excalidraw's own shape; updateScene types it as the whole.
  if (def.arrowType) api.updateScene({ appState: { currentItemArrowType: def.arrowType } as AppState });
  api.setActiveTool({ type: def.tool });
}

/** Sets the zoom (a ratio) and keeps the middle of the view where it is. */
export function setZoom(api: ExcalidrawImperativeAPI, zoom: number): void {
  const state = api.getAppState();
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  const next = zoomAroundCenter({ zoom: state.zoom.value, scrollX: state.scrollX, scrollY: state.scrollY, width: state.width, height: state.height }, clamped);
  api.updateScene({ appState: { zoom: { value: next.zoom }, scrollX: next.scrollX, scrollY: next.scrollY } as unknown as AppState });
}

/** One step in or out. */
export function stepZoom(api: ExcalidrawImperativeAPI, direction: 'in' | 'out'): void {
  const current = api.getAppState().zoom.value;
  setZoom(api, direction === 'in' ? current * 1.2 : current / 1.2);
}

/** Fits the drawing into the view. */
export function zoomToFit(api: ExcalidrawImperativeAPI): void {
  const drawn = api.getSceneElements();
  if (drawn.length > 0) api.scrollToContent(drawn, { fitToViewport: true, animate: true, viewportZoomFactor: 0.9 });
}

/** Fits the selected elements into the view; with nothing selected it fits the drawing. */
export function zoomToSelection(api: ExcalidrawImperativeAPI): void {
  const selected = api.getSceneElements().filter((element) => api.getAppState().selectedElementIds[element.id]);
  if (selected.length === 0) {
    zoomToFit(api);
    return;
  }
  api.scrollToContent(selected, { fitToViewport: true, animate: true, viewportZoomFactor: 0.9 });
}

/** Gives keyboard focus back to the canvas of the board `from` belongs to (after a tool was chosen from the bar). */
export function focusCanvas(from: Element | null): void {
  from?.closest('[data-whiteboard-root]')?.querySelector<HTMLElement>('.excalidraw')?.focus({ preventScroll: true });
}
