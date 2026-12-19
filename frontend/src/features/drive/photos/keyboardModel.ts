/**
 * @file keyboardModel.ts
 * @description Arrow-key movement over the justified rows as pure functions: left and right by tile (across row ends), up and down by row to the tile nearest in horizontal position, Home and End within a row (with Ctrl across the whole timeline).
 * Used by: PhotosView (the roving-tabindex grid).
 */
import { DAY_GAP, TILE_GAP, type TimelineRow } from "./rowsModel";

export interface GridRow {
  ids: string[];
  /** The horizontal centre of each tile in pixels. */
  centers: number[];
}

/** The tile rows of the list as a grid (headers and dividers are not part of it). */
export function gridRowsOf(rows: readonly TimelineRow[]): GridRow[] {
  const grid: GridRow[] = [];
  for (const row of rows) {
    if (row.kind !== "tiles") continue;
    let x = 0;
    const centers: number[] = [];
    // Days that share a row are one DAY_GAP apart.
    const starts = new Set(row.heads?.map((head) => head.start));
    row.widths.forEach((w, i) => {
      if (i > 0) x += starts.has(i) ? DAY_GAP : TILE_GAP;
      centers.push(x + w / 2);
      x += w;
    });
    grid.push({ ids: row.items.map((item) => item.id), centers });
  }
  return grid;
}

function nearest(row: GridRow, x: number): string | null {
  let best = -1;
  let distance = Infinity;
  row.centers.forEach((c, i) => {
    if (Math.abs(c - x) < distance) {
      distance = Math.abs(c - x);
      best = i;
    }
  });
  return row.ids[best] ?? null;
}

/** The id to focus after a key, or null when the key does nothing here. */
export function moveFocus(
  grid: readonly GridRow[],
  currentId: string,
  key: string,
  ctrl = false,
): string | null {
  const r = grid.findIndex((row) => row.ids.includes(currentId));
  const row = grid[r];
  if (!row) return null;
  const c = row.ids.indexOf(currentId);
  switch (key) {
    case "ArrowLeft":
      return c > 0
        ? (row.ids[c - 1] ?? null)
        : (grid[r - 1]?.ids.at(-1) ?? null);
    case "ArrowRight":
      return c < row.ids.length - 1
        ? (row.ids[c + 1] ?? null)
        : (grid[r + 1]?.ids[0] ?? null);
    case "ArrowUp": {
      const above = grid[r - 1];
      return above ? nearest(above, row.centers[c] ?? 0) : null;
    }
    case "ArrowDown": {
      const below = grid[r + 1];
      return below ? nearest(below, row.centers[c] ?? 0) : null;
    }
    case "Home":
      return ctrl ? (grid[0]?.ids[0] ?? null) : (row.ids[0] ?? null);
    case "End":
      return ctrl
        ? (grid.at(-1)?.ids.at(-1) ?? null)
        : (row.ids.at(-1) ?? null);
    default:
      return null;
  }
}
