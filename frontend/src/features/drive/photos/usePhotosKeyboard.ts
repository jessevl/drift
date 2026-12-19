/**
 * @file usePhotosKeyboard.ts
 * @description Keyboard and focus for the Photos grid: the roving tab stop, moving focus between tiles (scrolling the target into view), and the grid's key handler (size keys (+ and -), Z to cycle the grouping, Escape to clear the selection, Ctrl/Cmd+A to select every loaded photo, Delete and Ctrl/Cmd+Backspace to trash the selection or the focused photo with an Undo, Space to select, F to favourite, arrows and Home/End to move), the same keys as Drive's lists.
 * Used by: PhotosView.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { VirtualItem } from "@tanstack/react-virtual";
import type { Item } from "@/items/types";
import { cycleZoom, type Zoom } from "@/lib/photosZoom";
import { useSelectionStore } from "@/stores/selectionStore";
import { gridRowsOf, moveFocus } from "./keyboardModel";
import { rowIndexOfItem, type TimelineRow } from "./rowsModel";
import { zoomKeyHandler } from "./useZoomGestures";

export function usePhotosKeyboard({
  rows,
  items,
  scrollRef,
  visible,
  scrollToRow,
  selectedCount,
  zoom,
  chooseZoom,
  onSizeStep,
  onToggleStar,
  onTrash,
  selectedItems,
}: {
  rows: TimelineRow[];
  items: Item[];
  scrollRef: RefObject<HTMLElement | null>;
  visible: VirtualItem[];
  scrollToRow: (index: number, align?: "start" | "center" | "auto") => void;
  selectedCount: number;
  zoom: Zoom;
  chooseZoom: (next: Zoom, anchor?: string) => void;
  onSizeStep: (direction: "bigger" | "smaller") => void;
  onToggleStar: (item: Item) => void;
  /** Trashes these photos (with the Undo toast). */
  onTrash: (items: readonly Item[]) => void;
  selectedItems: readonly Item[];
}) {
  const grid = useMemo(() => gridRowsOf(rows), [rows]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const tabStopId =
    focusedId && grid.some((row) => row.ids.includes(focusedId))
      ? focusedId
      : (grid[0]?.ids[0] ?? null);
  const wantFocus = useRef<string | null>(null);
  const focusPhoto = useCallback(
    (id: string, focus: boolean) => {
      setFocusedId(id);
      const index = rowIndexOfItem(rows, id);
      if (index >= 0) scrollToRow(index, "auto");
      if (focus) wantFocus.current = id;
    },
    [rows, scrollToRow],
  );
  useEffect(() => {
    const id = wantFocus.current;
    if (!id) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(
      `[data-photo-id="${CSS.escape(id)}"] [data-photo-link]`,
    );
    if (el) {
      el.focus({ preventScroll: true });
      wantFocus.current = null;
    }
  }, [visible, focusedId, scrollRef]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select")) return;
    zoomKeyHandler((direction) => onSizeStep(direction))(event);
    if (event.defaultPrevented) return;
    if (event.key === "Escape" && selectedCount > 0) {
      useSelectionStore.getState().clearSelection();
      return;
    }
    const meta = event.metaKey || event.ctrlKey;
    if (meta && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      useSelectionStore.getState().selectAll();
      return;
    }
    if (event.key === "Delete" || (event.key === "Backspace" && meta)) {
      const focused = target.closest<HTMLElement>("[data-photo-id]")?.dataset.photoId;
      const list = selectedItems.length > 0 ? selectedItems : items.filter((i) => i.id === focused);
      if (list.length > 0) {
        event.preventDefault();
        onTrash(list);
        return;
      }
    }
    if (
      (event.key === "z" || event.key === "Z") &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      chooseZoom(cycleZoom(zoom));
      return;
    }
    const id = target.closest<HTMLElement>("[data-photo-id]")?.dataset.photoId;
    if (!id) return;
    const item = items.find((i) => i.id === id);
    if (event.key === " " && item) {
      event.preventDefault();
      useSelectionStore.getState().toggle({ type: "file", id });
    } else if (
      (event.key === "f" || event.key === "F") &&
      item &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      event.preventDefault();
      onToggleStar(item);
    } else {
      const next = moveFocus(
        grid,
        id,
        event.key,
        event.ctrlKey || event.metaKey,
      );
      if (next) {
        event.preventDefault();
        focusPhoto(next, true);
      }
    }
  };
  return { onKeyDown, focusPhoto, tabStopId };
}
