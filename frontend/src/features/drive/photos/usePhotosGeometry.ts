/**
 * @file usePhotosGeometry.ts
 * @description The Photos view's layout: measures the list, builds the rows for the zoom level and photo size, virtualizes them, labels the visible places, and keeps the reader's place (the row at the top) when the zoom, size or window changes or rows appear above it.
 * Used by: PhotosView.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Item } from "@/items/types";
import type { MediaMonth } from "@/api/mediaApi";
import type { Zoom } from "@/lib/photosZoom";
import type { PhotoSize } from "@/lib/photosSize";
import { monthsOfRows } from "./placeMonths";
import { monthOf } from "./photoFacts";
import { anchoredScrollTop, buildRows, type TimelineRow, rowIndexAtOffset, rowIndexForAnchor, rowOffsets, type PhotoAnchor } from "./rowsModel";
import { usePlaceLabels } from "./usePlaceLabels";

/** The id of the first photo a row shows or heads ('' for cards). */
function firstItemId(row: TimelineRow): string {
  return (row.kind === "tiles" ? row.items[0]?.id : row.kind === "day" ? row.ids[0] : undefined) ?? "";
}

/** Whether the row shows the photo, or is the header of its day. */
function rowHolds(row: TimelineRow, id: string): boolean {
  return row.kind === "tiles" ? row.items.some((item) => item.id === id) : row.kind === "day" && row.ids.includes(id);
}

/** The tallest a tile may be, as a share of the window's height. */
const MAX_TILE_VIEWPORT_SHARE = 0.7;

/** The phone's line under the bar (PhotosPhoneBar), which the list's top padding holds free. */
export const PHONE_BAR_PX = 44;
/** In Days that line takes over a day's name when the header's own text has gone under it: this far below the line's top edge. */
const PHONE_DAY_LINE_PX = 12;

export function usePhotosGeometry({
  workspace,
  zoom,
  size,
  items,
  months,
  newestLoaded,
  oldestLoaded,
  busy,
  phone,
  phoneBar,
}: {
  workspace: string | null;
  zoom: Zoom;
  size: PhotoSize;
  items: Item[];
  months: MediaMonth[];
  newestLoaded: boolean;
  oldestLoaded: boolean;
  busy: boolean;
  /** Rows run edge to edge. */
  phone: boolean;
  /** The phone's line under the bar shows; in Days, a day's header rests under the line. */
  phoneBar: boolean;
}) {
  const scrollRef = useRef<HTMLElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // The list is not there while the empty state shows, so it is measured whenever it appears.
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const attachList = useCallback((element: HTMLDivElement | null) => {
    listRef.current = element;
    setList(element);
  }, []);
  const [width, setWidth] = useState(0);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [topInset, setTopInset] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    const head = headRef.current;
    const scroller = scrollRef.current;
    if (!list || !scroller) return;
    // Layout is recomputed at most once per animation frame, however often the size changes.
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        setWidth(Math.floor(list.getBoundingClientRect().width));
        setScrollMargin(list.offsetTop);
        setTopInset(parseFloat(getComputedStyle(scroller).paddingTop) || 0);
      });
    };
    setWidth(Math.floor(list.getBoundingClientRect().width));
    setScrollMargin(list.offsetTop);
    setTopInset(parseFloat(getComputedStyle(scroller).paddingTop) || 0);
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    if (head) observer.observe(head);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [list]);

  const rows = useMemo(
    () =>
      buildRows({
        zoom,
        size,
        // A tile never grows taller than most of the screen; a resize changes `width` too, which rebuilds the rows.
        maxTileHeight: Math.round(window.innerHeight * MAX_TILE_VIEWPORT_SHARE),
        width,
        items,
        months: months,
        newestLoaded,
        oldestLoaded,
        bleed: phone,
      }),
    [zoom, size, width, items, months, newestLoaded, oldestLoaded, phone],
  );
  const { starts, total: listHeight } = useMemo(() => rowOffsets(rows), [rows]);
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => rows[index]?.height ?? 0,
    getItemKey: (index) => rows[index]?.key ?? index,
    overscan: 4,
    scrollMargin,
  });
  useEffect(() => {
    virtualizer.measure();
  }, [rows, virtualizer]);
  const visible = virtualizer.getVirtualItems();
  const places = usePlaceLabels(
    workspace,
    useMemo(
      () => monthsOfRows(visible.map((v) => rows[v.index])),
      [visible, rows],
    ),
    zoom === "days" || zoom === "months",
  );
  const scrollTop = virtualizer.scrollOffset ?? 0;
  // Where the row at the top is read: the list's top padding, or in the phone's Days a line inside the bar that names the day.
  const underBar = phoneBar && zoom === "days" ? PHONE_BAR_PX : 0;
  const topLine = topInset - (underBar > 0 ? underBar - PHONE_DAY_LINE_PX : 0);
  const listY = Math.max(0, scrollTop + topLine - scrollMargin);
  const topIndex = rows.length > 0 ? rowIndexAtOffset(starts, listY) : 0;
  const topAt = rows[topIndex]?.at ?? "";
  const currentMonth = topAt ? monthOf(topAt) : null;

  const scrollToRow = useCallback(
    (index: number, align: "start" | "center" | "auto" = "start") => {
      const row = rows[index];
      if (!row) return;
      if (align === "start") {
        // Measured now: the state copies of these can lag a layout change by a frame.
        const margin = listRef.current?.offsetTop ?? scrollMargin;
        const inset = scrollRef.current
          ? parseFloat(getComputedStyle(scrollRef.current).paddingTop) ||
            topInset
          : topInset;
        const top = Math.max(0, margin + (starts[index] ?? 0) - inset + underBar + 8);
        // Straight on the element: the virtualizer's own offset follows the scroll event a frame later, and the place-keeping below (and the loading of newer photos) reads the real position.
        if (scrollRef.current) scrollRef.current.scrollTop = top;
        else virtualizer.scrollToOffset(top);
      } else virtualizer.scrollToIndex(index, { align });
    },
    [rows, starts, scrollMargin, topInset, underBar, virtualizer],
  );

  // ---- keeping the place -------------------------------------------------------------------------------------------
  /** Set when the zoom, size or window changes on purpose: where to scroll once the new rows exist (a photo under the fingers wins over the date at the top). */
  const pending = useRef<{ at: string; photo?: PhotoAnchor } | null>(null);
  /** The row at the top before the last change, to keep it there when rows appear above it. */
  const topRow = useRef<{ key: string; at: string; item: string; start: number } | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || rows.length === 0 || width === 0) return;
    if (pending.current) {
      if (busy) return;
      const photo = pending.current.photo;
      const top = photo ? anchoredScrollTop(rows, starts, photo, listRef.current?.offsetTop ?? 0) : null;
      if (top !== null) {
        pending.current = null;
        el.scrollTop = top;
        return;
      }
      const index =
        pending.current.at === "latest"
          ? 0
          : rowIndexForAnchor(rows, pending.current.at);
      pending.current = null;
      scrollToRow(index);
      return;
    }
    const was = topRow.current;
    if (!was) return;
    // A row's key changes when its day is packed differently (photos arrived above: a short day now shares a row, or stopped doing so): then the row that starts at the same moment, or the next older one, is the place.
    let index = rows.findIndex((row) => row.key === was.key);
    if (index < 0 && was.item) index = rows.findIndex((row) => rowHolds(row, was.item));
    if (index < 0) index = rows.findIndex((row) => row.at !== "" && row.at <= was.at);
    const delta = index >= 0 ? (starts[index] ?? 0) - was.start : 0;
    if (delta !== 0) el.scrollTop += delta;
  }, [rows, starts, width, busy, scrollToRow]);
  /** The row at the top by the element's real scroll position. The virtualizer's offset is state that trails the scroll event by a frame; a jump or a correction just made is not in it yet, and a row kept from it would be the wrong one. */
  const topRowNow = useCallback(() => {
    const el = scrollRef.current;
    if (!el || rows.length === 0) return 0;
    const margin = listRef.current?.offsetTop ?? scrollMargin;
    return rowIndexAtOffset(starts, Math.max(0, el.scrollTop + topLine - margin));
  }, [rows, starts, scrollMargin, topLine]);
  // Remembered when the rows change and on every scroll, not after every render: reading the scroll position after a render that changed the DOM forces a layout (27 ms of the click that opens Quick Look).
  useLayoutEffect(() => {
    const remember = () => {
      const index = topRowNow();
      const row = rows[index];
      topRow.current = row ? { key: row.key, at: row.at, item: firstItemId(row), start: starts[index] ?? 0 } : null;
    };
    remember();
    const el = scrollRef.current;
    el?.addEventListener("scroll", remember, { passive: true });
    return () => el?.removeEventListener("scroll", remember);
  }, [rows, starts, topRowNow]);
  return {
    scrollRef,
    headRef,
    attachList,
    width,
    scrollMargin,
    rows,
    starts,
    listHeight,
    virtualizer,
    visible,
    places,
    listY,
    topIndex,
    topAt,
    currentMonth,
    topRowNow,
    scrollToRow,
    pendingRef: pending,
  };
}
