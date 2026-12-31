/**
 * @file layout.ts
 * @description The geometry of the virtualized modes: how many tiles fit in a row, how tall a row of tiles is, and the table's column template. Pure, so it is tested without a browser.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageCollection.tsx (the grid layout)
 *
 * Used by: the table, list and grid modes.
 */
import { COLUMN_IDS, type ColumnId } from '@/items/viewSettings';

/** Row heights of the list-like modes, in pixels (the table's 52 px comes from the design (room for a 32 px thumbnail); a phone row has two lines and a 44 px menu button). */
export const ROW_HEIGHT: Record<'table' | 'list' | 'phone', number> = { table: 52, list: 52, phone: 64 };

/** Compact tightens the table and list rows; the phone row keeps its 44 px touch target. */
const COMPACT_ROW_HEIGHT: Record<'table' | 'list' | 'phone', number> = { table: 36, list: 42, phone: 64 };

export function rowHeights(density: 'comfortable' | 'compact'): Record<'table' | 'list' | 'phone', number> {
  return density === 'compact' ? COMPACT_ROW_HEIGHT : ROW_HEIGHT;
}

export const TILE_GAP = 16;

interface TileSpec {
  /** Narrowest a tile may get; more columns are added while they fit. */
  min: number;
  /** Height of the part under the picture (name and one metadata line). */
  caption: number;
  /** Thumbnail height as a share of the tile's width (4:3 is 0.75). */
  ratio: number;
}

const GRID_TILE: TileSpec = { min: 176, caption: 58, ratio: 0.75 };
/** Two tiles stand side by side down to this width each, so a phone shows a grid and not one large picture after another. */
const PAIR_MIN = 136;
/** Under this width a tile is one of such a pair, and its line of metadata keeps to one fact. */
export const NARROW_TILE = GRID_TILE.min;

export interface TileLayout {
  columns: number;
  /** Width of one tile. */
  tileWidth: number;
  /** Height of one line of tiles, gap included. */
  lineHeight: number;
}

/** How many tiles fit in a row of this width, and how large each is. */
export function tileLayout(width: number): TileLayout {
  const spec = GRID_TILE;
  const columns = Math.max(width >= 2 * PAIR_MIN + TILE_GAP ? 2 : 1, Math.floor((width + TILE_GAP) / (spec.min + TILE_GAP)));
  const tileWidth = Math.floor((width - TILE_GAP * (columns - 1)) / columns);
  const picture = Math.round(tileWidth * spec.ratio);
  return { columns, tileWidth, lineHeight: picture + spec.caption + TILE_GAP };
}

/** The picture height of a tile (the thumbnail's 4:3). */
export function pictureHeight(tileWidth: number): number {
  return Math.round(tileWidth * GRID_TILE.ratio);
}

const COLUMN_WIDTHS: Record<ColumnId, string> = {
  people: '88px',
  modified: '216px',
  size: '84px',
  type: '120px',
  created: '140px',
  tags: '136px',
};

/** The narrowest the name column may get before the lower-priority columns give way (its glyph, checkbox and a few words). */
export const NAME_MIN_WIDTH = 240;
/** Table row padding (both sides), the gap between cells, and the row actions column (star, share, more). */
const ROW_PADDING = 24;
const CELL_GAP = 12;
const MENU_WIDTH = 96;

/** Which columns go first when the table is narrow: the last of these hides first. */
const COLUMN_PRIORITY: readonly ColumnId[] = ['modified', 'size', 'tags', 'people', 'type', 'created'];

/** The CSS grid template of the table: the name takes the rest (never under its minimum), then the chosen columns, then the row menu. */
export function tableTemplate(columns: readonly ColumnId[]): string {
  return [`minmax(${NAME_MIN_WIDTH}px, 1fr)`, ...columns.map((id) => COLUMN_WIDTHS[id]), `${MENU_WIDTH}px`].join(' ');
}

/**
 * The columns after the person checked `added` in a table this wide. A table too narrow for every checked column drops the
 * lowest-priority ones, which would hide the pick; so the checked columns that rank lowest are unchecked instead, until the new one shows.
 */
export function makeRoomFor(columns: readonly ColumnId[], added: ColumnId, width: number): ColumnId[] {
  const next = COLUMN_IDS.filter((id) => id === added || columns.includes(id));
  for (const id of [...COLUMN_PRIORITY].reverse()) {
    if (fittingColumns(next, width).includes(added)) break;
    if (id !== added && next.includes(id)) next.splice(next.indexOf(id), 1);
  }
  return next;
}

/** The chosen columns that fit next to a name of at least NAME_MIN_WIDTH in a table this wide, dropping the lowest-priority ones first and keeping the chosen order. */
export function fittingColumns(columns: readonly ColumnId[], width: number): ColumnId[] {
  const kept = new Set<ColumnId>();
  let used = NAME_MIN_WIDTH + MENU_WIDTH + ROW_PADDING + CELL_GAP;
  for (const id of COLUMN_PRIORITY) {
    if (!columns.includes(id)) continue;
    const need = parseInt(COLUMN_WIDTHS[id], 10) + CELL_GAP;
    if (used + need > width) break;
    used += need;
    kept.add(id);
  }
  return columns.filter((id) => kept.has(id));
}
