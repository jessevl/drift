/**
 * @file placeMonths.ts
 * @description Which months the rows in view belong to, so place names are asked for just those: the months of the visible day headers (Days zoom) and of the visible month cards (Months zoom).
 * Used by: PhotosView.
 */
import type { TimelineRow } from "./rowsModel";

/** `YYYY-MM` keys, in order of first appearance. */
export function monthsOfRows(
  rows: readonly (TimelineRow | undefined)[],
): string[] {
  const months: string[] = [];
  const add = (month: string) => {
    if (month && !months.includes(month)) months.push(month);
  };
  for (const row of rows) {
    if (row?.kind === "day") add(row.day.slice(0, 7));
    else if (row?.kind === "tiles") for (const head of row.heads ?? []) add(head.day.slice(0, 7));
    else if (row?.kind === "cards")
      for (const card of row.cards) if (card.kind === "month") add(card.period);
  }
  return months;
}
