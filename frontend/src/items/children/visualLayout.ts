/**
 * @file visualLayout.ts
 * @description The geometry of the Visual mode: recency groups flattened into virtual lines (a heading line, then lines of tiles), with the tile width for the available width and the line each item sits on, so keyboard movement can scroll to it. Pure, so it is tested without a browser.
 *
 * Used by: VisualMode.
 */
import type { Item } from '@/items/types';
import type { RecencyGroup } from '@/stores/selectors/recency';

export const VISUAL_GAP = 16;
/** Narrowest a tile may get; more columns are added while they fit. */
export const VISUAL_MIN_TILE = 188;
/** Height of a group heading line and of the name row under a tile's picture. */
export const HEADING_HEIGHT = 44;
const CAPTION_HEIGHT = 34;
/** The picture is a little shorter than wide, like the design's large previews. */
const PICTURE_RATIO = 0.9;

export type VisualLine =
  | { kind: 'heading'; id: string; label: string; count: number; height: number }
  | { kind: 'tiles'; id: string; indices: number[]; height: number };

export interface VisualLayout {
  lines: VisualLine[];
  columns: number;
  tileWidth: number;
  picture: number;
  /** The line an item (by its index in the flat list) sits on. */
  lineOf: number[];
}

/** How many tiles fit in a row of this width, and how wide each is. */
export function visualColumns(width: number): { columns: number; tileWidth: number } {
  const columns = Math.max(1, Math.floor((width + VISUAL_GAP) / (VISUAL_MIN_TILE + VISUAL_GAP)));
  return { columns, tileWidth: Math.floor((width - VISUAL_GAP * (columns - 1)) / columns) };
}

/** The lines of the groups at this width. `items` is the flat list the groups were made from; an item's index in it is what the view selects by. */
export function visualLayout(groups: readonly RecencyGroup[], items: readonly Item[], width: number): VisualLayout {
  const { columns, tileWidth } = visualColumns(width);
  const picture = Math.round(tileWidth * PICTURE_RATIO);
  const tileLine = picture + CAPTION_HEIGHT + VISUAL_GAP;
  const indexOf = new Map(items.map((item, index) => [item.id, index]));
  const lines: VisualLine[] = [];
  const lineOf: number[] = new Array<number>(items.length).fill(0);
  for (const group of groups) {
    lines.push({ kind: 'heading', id: `h-${group.id}`, label: group.label, count: group.items.length, height: HEADING_HEIGHT });
    for (let start = 0; start < group.items.length; start += columns) {
      const indices = group.items
        .slice(start, start + columns)
        .map((item) => indexOf.get(item.id))
        .filter((index): index is number => index !== undefined);
      for (const index of indices) lineOf[index] = lines.length;
      lines.push({ kind: 'tiles', id: `t-${group.id}-${start}`, indices, height: tileLine });
    }
  }
  return { lines, columns, tileWidth, picture, lineOf };
}
