/**
 * @file styleBarPlacement.ts
 * @description Where the contextual style bar floats: centred above the selection, flipped below it when there is no room above, and kept clear of the tool dock and the edges of the board. Pure, so the rule is tested without a canvas.
 * Used by: StyleBar.
 */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { ViewValues } from './toolbarState';

/** The bar's height and the gap between it and the selection. */
const BAR_HEIGHT = 44;
const GAP = 12;
/** The left edge the bar stays right of: the dock's width plus its margins. */
const DOCK_CLEARANCE = 84;
const EDGE = 8;

export interface Placement {
  /** The bar's horizontal centre, in pixels from the board's left. */
  centerX: number;
  top: number;
}

/** The box around the elements, in scene units, or null for no elements. */
export function boundsOf(elements: readonly ExcalidrawElement[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const element of elements) {
    minX = Math.min(minX, element.x, element.x + element.width);
    minY = Math.min(minY, element.y, element.y + element.height);
    maxX = Math.max(maxX, element.x, element.x + element.width);
    maxY = Math.max(maxY, element.y, element.y + element.height);
  }
  return { minX, minY, maxX, maxY };
}

/** The placement for a bar of `barWidth` pixels over the selection, or null when nothing is selected. */
export function placeStyleBar(selected: readonly ExcalidrawElement[], view: ViewValues, zoom: number, barWidth: number): Placement | null {
  const box = boundsOf(selected);
  if (!box) return null;
  const left = (box.minX + view.scrollX) * zoom;
  const right = (box.maxX + view.scrollX) * zoom;
  const top = (box.minY + view.scrollY) * zoom;
  const bottom = (box.maxY + view.scrollY) * zoom;
  const half = barWidth / 2;
  const lowest = DOCK_CLEARANCE + half;
  const highest = Math.max(lowest, view.width - half - EDGE);
  const centerX = Math.min(Math.max((left + right) / 2, lowest), highest);
  const above = top - GAP - BAR_HEIGHT;
  const placed = above >= EDGE ? above : bottom + GAP;
  return { centerX, top: Math.min(Math.max(placed, EDGE), Math.max(EDGE, view.height - BAR_HEIGHT - EDGE)) };
}
