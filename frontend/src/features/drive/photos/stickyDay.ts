/**
 * @file stickyDay.ts
 * @description Which day the sticky header names, and which day headers hide under it. It names the day whose header is
 * at or above the pin line (`listY`, in list pixels); none at the top, none under a row that carries several short days'
 * own headers, and none while such a row's headers are inside its band: the sticky bar is translucent glass, and text
 * under it read through as a ghost. A day header inside the band hides, since the bar says the same.
 * Used by: PhotosView.
 */
import { rowIndexAtOffset, type TimelineRow } from "./rowsModel";

type DayRow = Extract<TimelineRow, { kind: "day" }>;

export function stickyDayOf(rows: readonly TimelineRow[], starts: readonly number[], listY: number, band: number): DayRow | undefined {
  if (listY <= 0 || rows.length === 0) return undefined;
  const top = rowIndexAtOffset(starts, listY);
  let header: TimelineRow | undefined;
  for (let i = top; i >= 0 && !header; i--) {
    const row = rows[i];
    if (row && (row.kind === "day" || (row.kind === "tiles" && row.heads !== undefined))) header = row;
  }
  if (header?.kind !== "day") return undefined;
  for (let i = top + 1; i < rows.length && (starts[i] ?? Infinity) < listY + band; i++) {
    const row = rows[i];
    if (row?.kind === "tiles" && row.heads !== undefined) return undefined;
  }
  return header;
}

/** Whether a row whose top is at `top` (list pixels) is a day header inside the sticky bar's band. */
export function headerUnderSticky(row: TimelineRow, top: number, listY: number, band: number): boolean {
  return row.kind === "day" && top < listY + band && top + row.height > listY;
}
