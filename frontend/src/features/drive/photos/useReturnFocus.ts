/**
 * @file useReturnFocus.ts
 * @description Brings Photos back to the photo last viewed (in Quick Look): scrolls to it when it is loaded, jumps the timeline to its date when the loaded window does not cover it, and loads older pages while it is still missing.
 * Used by: PhotosView.
 */
import { useEffect, useRef } from "react";
import type { Item } from "@/items/types";
import { usePhotosContextStore } from "@/stores/photosContextStore";
import type { Zoom } from "@/lib/photosZoom";
import { rowIndexOfItem, type TimelineRow } from "./rowsModel";
import { windowCovers, type Timeline } from "./useTimeline";

interface ReturnFocusInput {
  zoom: Zoom;
  rows: readonly TimelineRow[];
  items: readonly Item[];
  timeline: Timeline;
  newestLoaded: boolean;
  oldestLoaded: boolean;
  /** Photos is the backdrop of Quick Look: scroll, but do not take keyboard focus. */
  behindQuickLook: boolean;
  focusPhoto: (id: string, focus: boolean) => void;
  scrollToRow: (index: number, align: "start" | "center" | "auto") => void;
}

export function useReturnFocus({
  zoom,
  rows,
  items,
  timeline,
  newestLoaded,
  oldestLoaded,
  behindQuickLook,
  focusPhoto,
  scrollToRow,
}: ReturnFocusInput): void {
  const focusId = usePhotosContextStore((s) => s.focusId);
  const focusAt = usePhotosContextStore((s) => s.focusAt);
  const handledFocus = useRef<string | null>(null);
  useEffect(() => {
    if (
      !focusId ||
      handledFocus.current === focusId ||
      (zoom !== "days" && zoom !== "all") ||
      timeline.busy ||
      items.length === 0
    )
      return;
    const index = rowIndexOfItem(rows, focusId);
    if (index >= 0) {
      handledFocus.current = focusId;
      focusPhoto(focusId, !behindQuickLook);
      scrollToRow(index, "center");
    } else if (
      focusAt &&
      !windowCovers(items, focusAt, newestLoaded, oldestLoaded)
    ) {
      handledFocus.current = focusId;
      timeline.jump(focusAt.slice(0, 10));
      handledFocus.current = null; // look again when the window arrives
    } else if (!oldestLoaded) timeline.loadOlder();
  }, [
    focusId,
    focusAt,
    zoom,
    rows,
    items,
    timeline,
    newestLoaded,
    oldestLoaded,
    behindQuickLook,
    focusPhoto,
    scrollToRow,
  ]);
}
