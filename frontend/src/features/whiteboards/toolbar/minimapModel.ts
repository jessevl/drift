/**
 * @file minimapModel.ts
 * @description The geometry of the board's minimap: every element as a small rectangle (or ellipse), the visible part of the board as an outline, and the way back from a point on the minimap to a point on the board. Pure, so it is tested without a canvas.
 * Used by: Minimap.
 */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { ViewValues } from './toolbarState';

export interface MiniItem {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  ellipse: boolean;
  /** The element's own color: its fill, or its stroke when it has no fill. */
  color: string;
}

export interface MinimapModel {
  items: MiniItem[];
  /** The visible part of the board, in minimap pixels. */
  viewport: { x: number; y: number; width: number; height: number };
  /** The board point under a point of the minimap. */
  toScene: (x: number, y: number) => { x: number; y: number };
}

/** Space kept free around the drawing inside the minimap, in pixels. */
const PADDING = 14;

/** The minimap of `elements` and the view, fitted into a `width` by `height` box. */
export function minimapModel(elements: readonly ExcalidrawElement[], view: ViewValues, zoom: number, width: number, height: number): MinimapModel {
  const live = elements.filter((element) => !element.isDeleted);
  const sceneView = { x: -view.scrollX, y: -view.scrollY, width: view.width / zoom, height: view.height / zoom };
  let minX = sceneView.x;
  let minY = sceneView.y;
  let maxX = sceneView.x + sceneView.width;
  let maxY = sceneView.y + sceneView.height;
  for (const element of live) {
    minX = Math.min(minX, element.x, element.x + element.width);
    minY = Math.min(minY, element.y, element.y + element.height);
    maxX = Math.max(maxX, element.x, element.x + element.width);
    maxY = Math.max(maxY, element.y, element.y + element.height);
  }
  const worldWidth = Math.max(1, maxX - minX);
  const worldHeight = Math.max(1, maxY - minY);
  const scale = Math.min((width - PADDING * 2) / worldWidth, (height - PADDING * 2) / worldHeight);
  const offsetX = (width - worldWidth * scale) / 2;
  const offsetY = (height - worldHeight * scale) / 2;
  const px = (x: number) => offsetX + (x - minX) * scale;
  const py = (y: number) => offsetY + (y - minY) * scale;
  return {
    items: live.map((element) => ({
      id: element.id,
      x: px(Math.min(element.x, element.x + element.width)),
      y: py(Math.min(element.y, element.y + element.height)),
      width: Math.max(2, Math.abs(element.width) * scale),
      height: Math.max(2, Math.abs(element.height) * scale),
      ellipse: element.type === 'ellipse',
      color: element.backgroundColor !== 'transparent' ? element.backgroundColor : element.strokeColor,
    })),
    viewport: { x: px(sceneView.x), y: py(sceneView.y), width: sceneView.width * scale, height: sceneView.height * scale },
    toScene: (x, y) => ({ x: minX + (x - offsetX) / scale, y: minY + (y - offsetY) / scale }),
  };
}
