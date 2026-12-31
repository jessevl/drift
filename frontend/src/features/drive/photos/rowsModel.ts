/**
 * @file rowsModel.ts
 * @description Turns the loaded timeline (or the month summary) a zoom level and a photo size into the virtual rows the list draws, each with its exact pixel height, so the virtualizer never measures the DOM: day headers with justified tile rows (Days), month dividers with denser rows (All), and grids of cards (Months, Years). Also maps between rows, photos and dates, which is how the date at the top of the viewport survives a zoom change.
 * Photo size (see lib/photosSize) scales the tile rows' target height and the cards' columns here, so the exact heights follow it.
 * Used by: PhotosView, useTimeline's anchor handling.
 */
import type { MediaMonth } from "@/api/mediaApi";
import type { Item } from "@/items/types";
import {
  aspectOf,
  countLabel,
  dayLabel,
  shortDayLabel,
  dayOf,
  localTaken,
  isVideo,
  monthLabel,
  monthOf,
} from "./photoFacts";
import { apportion, layoutRows, MAX_FILL_STRETCH } from "./justify";
import type { Zoom } from "@/lib/photosZoom";
import { DEFAULT_SIZE, cardColumnsFor, scaledTarget, type PhotoSize } from "@/lib/photosSize";

export const TILE_GAP = 4;
export const DAYS_TARGET_HEIGHT = 168;
export const ALL_TARGET_HEIGHT = 120;
/** A day header: 30 px bar plus the space above it that separates days. */
export const DAY_HEADER_HEIGHT = 52;
export const MONTH_DIVIDER_HEIGHT = 34;
/** Space between the days that share a row. */
export const DAY_GAP = 16;
/** Days with few photos share a row; the row's tiles may shrink to this share of the target height to fit one more day. */
const STRIP_MIN_SCALE = 0.75;
const STRIP_MAX_DAYS = 6;
/** Room a packed day's header needs: the select circle, its gap and the whole short date, never cut: the date's length decides ("Sep 23, 2023" needs more than "Sun, Oct 12"). */
const STRIP_HEAD_BASE = 34;
const STRIP_CHAR_WIDTH = 9;
const headWidth = (day: string) => STRIP_HEAD_BASE + shortDayLabel(day).length * STRIP_CHAR_WIDTH;
export const CARD_GAP = 12;
/** The margin a row of cards keeps where the photos run edge to edge. */
export const CARDS_INSET = 12;
/** Cards side by side on a phone, whatever the photo size: a narrower card has no room for "September 2026". */
const PHONE_CARD_COLUMNS = 2;
/** Cards are a 4:3 window onto the cover. */
export const CARD_RATIO = 0.75;

/** One day of a shared row. */
export interface DayHead {
  day: string;
  label: string;
  ids: string[];
  /** Index of the day's first photo in the row. */
  start: number;
  /** Index after its last photo. */
  end: number;
}

export interface Card {
  /** `month:2026-10` or `year:2026`. */
  id: string;
  kind: "month" | "year";
  /** `2026-10` or `2026`. */
  period: string;
  label: string;
  count: number;
  cover: Item | null;
}

interface RowBase {
  key: string;
  /** Pixels the row takes in the list, spacing included. */
  height: number;
  /** The newest capture time in the row (cards: the end of their period); rows run newest first, so this never increases. */
  at: string;
}

export type TimelineRow =
  | (RowBase & {
      kind: "day";
      day: string;
      label: string;
      count: string;
      ids: string[];
    })
  | (RowBase & { kind: "divider"; month: string; label: string })
  | (RowBase & {
      kind: "tiles";
      items: Item[];
      widths: number[];
      tileHeight: number;
      full: boolean;
      /** A row that carries the headers of several short days: each day's header sits over its photos, the photos from `start` up to the next day's. */
      heads?: DayHead[];
    })
  | (RowBase & {
      kind: "cards";
      cards: Card[];
      side: number;
      cardHeight: number;
    });

export interface RowsInput {
  zoom: Zoom;
  /** Width of the list in pixels. */
  width: number;
  /** The loaded window of the timeline, newest first. */
  items: readonly Item[];
  /** Months with counts (and covers where fetched), newest first; used by Months and Years. */
  months: readonly MediaMonth[];
  /** The window's newest end is the newest photo there is. */
  newestLoaded: boolean;
  /** The window's oldest end is the oldest photo there is. */
  oldestLoaded: boolean;
  /** Photo size step: scales the justified rows' target height and sets the cards' columns. Defaults to today's size. */
  size?: PhotoSize;
  /** Tallest a tile may be (a share of the viewport), so the largest step never makes a photo taller than the screen. */
  maxTileHeight?: number;
  /** The rows run from edge to edge (a phone): every row of photos fills the width, and only cards keep a margin. */
  bleed?: boolean;
}

/** Columns of the cards grid at the default size: 3 on a phone up to 6 on a wide screen. */
export function cardColumns(width: number, size: PhotoSize = DEFAULT_SIZE): number {
  return cardColumnsFor(width, size);
}

const withAspect = (item: Item) => ({ item, aspect: aspectOf(item) });

function tileRows(
  items: readonly Item[],
  width: number,
  target: number,
  keyBase: string,
  fillLast = false,
): TimelineRow[] {
  const laid = layoutRows(items.map(withAspect), width, {
    targetHeight: target,
    gap: TILE_GAP,
    fillLast,
  });
  return laid.map((row, i) => {
    const photos = row.items.map((entry) => entry.item);
    return {
      kind: "tiles" as const,
      key: `${keyBase}:${photos[0]?.id ?? i}`,
      height: row.height + TILE_GAP,
      at: (photos[0] && localTaken(photos[0])) ?? "",
      items: photos,
      widths: row.widths,
      tileHeight: row.height,
      full: row.full,
    };
  });
}

/** Justified tile rows with no day headers or month dividers (the map's cell sheet reuses PhotosRow for them). */
export function justifiedRows(items: readonly Item[], width: number, target: number = ALL_TARGET_HEIGHT): TimelineRow[] {
  return tileRows(items, width, target, "sheet");
}

function groupConsecutive(
  items: readonly Item[],
  keyOf: (item: Item) => string,
): { key: string; items: Item[] }[] {
  const groups: { key: string; items: Item[] }[] = [];
  for (const item of items) {
    const key = keyOf(item);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, items: [item] });
  }
  return groups;
}

/** The photos of a short day: a day that fills less than one row (a single justified row, not stretched to the width). */
function isShortDay(items: readonly Item[], width: number, target: number): boolean {
  const laid = layoutRows(items.map(withAspect), width, { targetHeight: target, gap: TILE_GAP });
  return laid.length === 1 && laid[0]?.full === false;
}

/**
 * Consecutive short days share one row (like Google Photos), each with its own header over its photos, so a day with one photo does not take a whole row and header. The photos shrink to at most 75 % of the target height to fit one more day; the row never stretches past the target, unless it must fill the width (`fill`).
 * Returns how many groups the row took (1: not worth a shared row).
 */
function packDays(
  groups: readonly { key: string; items: Item[] }[],
  from: number,
  width: number,
  target: number,
  shorts: readonly boolean[],
  fill: boolean,
): { count: number; row?: TimelineRow } {
  const aspects = (items: readonly Item[]) => items.reduce((sum, item) => sum + aspectOf(item), 0);
  const fits = (take: number) => {
    const chosen = groups.slice(from, from + take);
    const gaps = chosen.reduce((sum, g) => sum + (g.items.length - 1) * TILE_GAP, 0) + (take - 1) * DAY_GAP;
    return (width - gaps) / chosen.reduce((sum, g) => sum + aspects(g.items), 0);
  };
  // A day's header ("Sat 12 Oct") needs room: no day of the row may end up narrower than its date needs.
  const roomy = (take: number) => {
    const h = Math.min(target, fits(take));
    return groups.slice(from, from + take).every((g) => aspects(g.items) * h + (g.items.length - 1) * TILE_GAP >= headWidth(g.key));
  };
  let take = 1;
  while (take < STRIP_MAX_DAYS && shorts[from + take] === true && fits(take + 1) >= target * STRIP_MIN_SCALE && roomy(take + 1)) take++;
  if (take < 2) return { count: 1 };
  const chosen = groups.slice(from, from + take);
  const height = Math.max(1, Math.floor(Math.min(fill ? target * MAX_FILL_STRETCH : target, fits(take))));
  const items = chosen.flatMap((g) => g.items);
  const room = width - (items.length - take) * TILE_GAP - (take - 1) * DAY_GAP;
  const heads: DayHead[] = [];
  let start = 0;
  for (const g of chosen) {
    heads.push({ day: g.key, label: shortDayLabel(g.key), ids: g.items.map((item) => item.id), start, end: start + g.items.length });
    start += g.items.length;
  }
  const first = items[0];
  return {
    count: take,
    row: {
      kind: "tiles",
      key: `days:${chosen[0]?.key ?? from}`,
      height: DAY_HEADER_HEIGHT + height + TILE_GAP,
      at: (first && localTaken(first)) ?? "",
      items,
      widths: fill ? apportion(items.map(aspectOf), room) : items.map((item) => Math.round(aspectOf(item) * height)),
      tileHeight: height,
      full: fill,
      heads,
    },
  };
}

function dayRows(input: RowsInput): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const groups = groupConsecutive(input.items, (item) => dayOf(localTaken(item)));
  const target = scaledTarget(DAYS_TARGET_HEIGHT, input.size ?? DEFAULT_SIZE, input.width, input.maxTileHeight);
  const shorts = groups.map((g) => input.width > 0 && isShortDay(g.items, input.width, target));
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    if (!group) continue;
    if (shorts[index] === true) {
      const packed = packDays(groups, index, input.width, target, shorts, input.bleed === true);
      if (packed.row) {
        rows.push(packed.row);
        index += packed.count - 1;
        continue;
      }
    }
    const videos = group.items.filter(isVideo).length;
    // The newest day is complete only when nothing newer exists above the window, the oldest only when nothing older
    // exists below it; every day in between is whole. An incomplete day says "so far" instead of claiming a total.
    const complete =
      (index > 0 || input.newestLoaded) &&
      (index < groups.length - 1 || input.oldestLoaded);
    rows.push({
      kind: "day",
      key: `day:${group.key}`,
      height: DAY_HEADER_HEIGHT,
      at: (group.items[0] && localTaken(group.items[0])) ?? "",
      day: group.key,
      label: dayLabel(group.key),
      count: countLabel(group.items.length - videos, videos, !complete),
      ids: group.items.map((item) => item.id),
    });
    rows.push(...tileRows(group.items, input.width, target, `day:${group.key}`, input.bleed));
  }
  return rows;
}

function allRows(input: RowsInput): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const group of groupConsecutive(input.items, (item) =>
    monthOf(localTaken(item)),
  )) {
    rows.push({
      kind: "divider",
      key: `month:${group.key}`,
      height: MONTH_DIVIDER_HEIGHT,
      at: (group.items[0] && localTaken(group.items[0])) ?? "",
      month: group.key,
      label: monthLabel(group.key),
    });
    rows.push(
      ...tileRows(
        group.items,
        input.width,
        scaledTarget(ALL_TARGET_HEIGHT, input.size ?? DEFAULT_SIZE, input.width, input.maxTileHeight),
        `month:${group.key}`,
        input.bleed,
      ),
    );
  }
  return rows;
}

/** The year cards of a summary: counts add up, the cover is the newest month's that has one. */
export function yearCards(months: readonly MediaMonth[]): Card[] {
  const cards: Card[] = [];
  for (const m of months) {
    const year = m.month.slice(0, 4);
    const last = cards[cards.length - 1];
    if (last && last.period === year) {
      last.count += m.count;
      last.cover ??= m.cover;
    } else
      cards.push({
        id: `year:${year}`,
        kind: "year",
        period: year,
        label: year,
        count: m.count,
        cover: m.cover,
      });
  }
  return cards;
}

export function monthCards(months: readonly MediaMonth[]): Card[] {
  return months.map((m) => ({
    id: `month:${m.month}`,
    kind: "month",
    period: m.month,
    label: monthLabel(m.month),
    count: m.count,
    cover: m.cover,
  }));
}

function cardRows(
  cards: readonly Card[],
  width: number,
  kind: "month" | "year",
  size: PhotoSize,
  bleed = false,
): TimelineRow[] {
  const columns = bleed ? PHONE_CARD_COLUMNS : cardColumns(width, size);
  const side = Math.floor((width - CARD_GAP * (columns - 1)) / columns);
  const cardHeight = Math.round(side * CARD_RATIO);
  const rows: TimelineRow[] = [];
  for (let i = 0; i < cards.length; i += columns) {
    const slice = cards.slice(i, i + columns);
    const first = slice[0];
    rows.push({
      kind: "cards",
      key: `cards:${kind}:${first?.period ?? i}`,
      height: cardHeight + CARD_GAP,
      at: first ? periodEnd(first.period) : "",
      cards: slice,
      side,
      cardHeight,
    });
  }
  return rows;
}

/** The last instant of a month or year, as a database time, so a row of cards sorts with photo rows of its period. */
export function periodEnd(period: string): string {
  return period.length === 4
    ? `${period}-12-31 23:59:59.999Z`
    : `${period}-31 23:59:59.999Z`;
}

/** All rows of the list for a zoom level. */
export function buildRows(input: RowsInput): TimelineRow[] {
  if (input.width <= 0) return [];
  const cardsWidth = input.bleed ? input.width - 2 * CARDS_INSET : input.width;
  switch (input.zoom) {
    case "years":
      return cardRows(yearCards(input.months), cardsWidth, "year", input.size ?? DEFAULT_SIZE, input.bleed);
    case "months":
      return cardRows(monthCards(input.months), cardsWidth, "month", input.size ?? DEFAULT_SIZE, input.bleed);
    case "all":
      return allRows(input);
    default:
      return dayRows(input);
  }
}

/** Where each row starts, and the total height. */
export function rowOffsets(rows: readonly TimelineRow[]): {
  starts: number[];
  total: number;
} {
  const starts: number[] = [];
  let total = 0;
  for (const row of rows) {
    starts.push(total);
    total += row.height;
  }
  return { starts, total };
}

/** The row to show for a date: the last row that starts at or after it (the row that holds it, or just above it). */
export function rowIndexForAnchor(
  rows: readonly TimelineRow[],
  at: string,
): number {
  let found = 0;
  for (let i = 0; i < rows.length; i++) {
    if ((rows[i]?.at ?? "") >= at) found = i;
    else break;
  }
  return found;
}

/** The first row at or before the end of a month: where a jump to that month lands (the newest photos of it). */
export function rowIndexOfPeriodStart(
  rows: readonly TimelineRow[],
  period: string,
): number {
  const end = periodEnd(period);
  const index = rows.findIndex((row) => row.at <= end);
  return index >= 0 ? index : Math.max(0, rows.length - 1);
}

/** The index of the first row that shows the photo, or -1. */
export function rowIndexOfItem(
  rows: readonly TimelineRow[],
  id: string,
): number {
  return rows.findIndex(
    (row) => row.kind === "tiles" && row.items.some((item) => item.id === id),
  );
}

/** A photo held in place through a size change: its id, where the pointer was on its row (0 top to 1 bottom) and how far below the scroll container's top edge the pointer was. */
export interface PhotoAnchor {
  id: string;
  ratio: number;
  offset: number;
}

/** The scroll position that puts the anchored photo's row back under the pointer, or null when the photo has no row (a card level). `margin` is where the list starts inside the scroll container. */
export function anchoredScrollTop(
  rows: readonly TimelineRow[],
  starts: readonly number[],
  anchor: PhotoAnchor,
  margin: number,
): number | null {
  const index = rowIndexOfItem(rows, anchor.id);
  const row = rows[index];
  if (index < 0 || !row) return null;
  return Math.max(0, Math.round(margin + (starts[index] ?? 0) + anchor.ratio * row.height - anchor.offset));
}

/** The first row at or below `offset` pixels (binary search over the starts). */
export function rowIndexAtOffset(
  starts: readonly number[],
  offset: number,
): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
