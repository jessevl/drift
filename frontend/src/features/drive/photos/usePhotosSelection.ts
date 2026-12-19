/**
 * @file usePhotosSelection.ts
 * @description Selection, favourites and deleting for the Photos view: which photos are selected (the shared selection store, container "photos"), which are starred, the click, open, heart and select-day handlers, and Delete with its Undo (the timeline drops the photos at once and puts them back, with fresh counts, after an undo).
 * Used by: PhotosView.
 */
import { useCallback, useEffect, useMemo, type MouseEvent } from "react";
import { useRouter } from "@tanstack/react-router";
import type { MediaFilter } from "@/api/mediaApi";
import { downloadItems, trashItems } from "@/items/actions/operations";
import type { ItemCommands } from "@/items/actions/useItemCommands";
import type { Item } from "@/items/types";
import { useItemStateStore } from "@/stores/itemStateStore";
import { photosHrefOfContext, usePhotosContextStore } from "@/stores/photosContextStore";
import { itemHref } from "@/items/hrefs";
import { isBurst } from "@/items/live/liveFacts";
import { useQuickLookStore } from "@/stores/quickLookStore";
import { useSelectionStore } from "@/stores/selectionStore";
import { chooseLiveDownload, chooseLiveParts } from "./liveDelete";
import type { MediaSummaryState } from "./useMediaSummary";
import type { Timeline } from "./useTimeline";

export function usePhotosSelection(params: {
  items: readonly Item[];
  filter: MediaFilter;
  timeline: Timeline;
  summary: MediaSummaryState;
  commands: ItemCommands;
}) {
  const { items, filter, timeline, summary, commands } = params;
  const router = useRouter();
  const selectedMap = useSelectionStore((s) => s.selected);
  const selecting = useSelectionStore((s) => s.selectionMode);
  const selected = useMemo(
    () =>
      new Set(
        Object.keys(selectedMap)
          .filter((k) => k.startsWith("file:"))
          .map((k) => k.slice(5)),
      ),
    [selectedMap],
  );
  useEffect(() => {
    useSelectionStore.getState().setVisible(
      "photos",
      items.map((item) => ({ type: "file" as const, id: item.id })),
    );
  }, [items]);
  useEffect(() => () => useSelectionStore.getState().clearSelection(), []);
  const states = useItemStateStore((s) => s.byItem);
  const starred = useMemo(
    () =>
      new Set(
        Object.values(states)
          .filter((s) => s.starred)
          .map((s) => s.item),
      ),
    [states],
  );
  const selectedItems = useMemo(
    () => items.filter((item) => selected.has(item.id)),
    [items, selected],
  );

  const dragItems = useCallback(
    (item: Item) => (selected.has(item.id) ? selectedItems : [item]),
    [selected, selectedItems],
  );

  const onSelect = useCallback((item: Item, event: MouseEvent) => {
    const store = useSelectionStore.getState();
    const ref = { type: "file" as const, id: item.id };
    if (event.shiftKey && store.anchor) store.selectRange(store.anchor, ref);
    else store.toggle(ref);
  }, []);
  const onOpen = useCallback(
    (item: Item, event?: MouseEvent) => {
      const open = () => usePhotosContextStore.getState().openFrom(items, item.id, undefined, summary.total > items.length);
      // A burst opens on its frames, which the route fetches: the plain link navigation does the rest.
      if (isBurst(item) || !event) {
        open();
        return;
      }
      // Quick Look paints in this click and nothing else runs in it: the timeline behind (the origin and the route change re-render the page, 60-80 ms) follows once the first frame is out.
      event.preventDefault();
      useQuickLookStore.getState().openFor(items, item.id, {
        partial: summary.total > items.length,
        // Closing before the route has taken over still goes back to Photos (the route sets the same later).
        onClose: (lastId) => {
          usePhotosContextStore.getState().focus(lastId);
          router.history.push(photosHrefOfContext());
        },
      });
      const href = itemHref(item.id);
      const stillOpen = () => {
        const shown = useQuickLookStore.getState();
        return shown.open && shown.items[shown.index]?.id === item.id;
      };
      // Two tasks, so neither is a long one: the origin first, the route change a frame later.
      requestAnimationFrame(() =>
        setTimeout(() => {
          if (!stillOpen()) return;
          open();
          requestAnimationFrame(() =>
            setTimeout(() => {
              if (stillOpen()) router.history.push(href);
            }, 0),
          );
        }, 0),
      );
    },
    [items, summary.total, router],
  );
  const onToggleStar = useCallback(
    (item: Item) => {
      void useItemStateStore
        .getState()
        .setFlag(
          item.id,
          "starred",
          !useItemStateStore.getState().byItem[item.id]?.starred,
        )
        .then(() => {
          if (filter === "favorites") summary.refresh();
        });
    },
    [filter, summary],
  );
  const onToggleDay = useCallback((ids: readonly string[]) => {
    const store = useSelectionStore.getState();
    const all = ids.every((id) => store.isSelected({ type: "file", id }));
    const current = store
      .getSelected()
      .filter((ref) => (all ? !ids.includes(ref.id) : true));
    store.setSelection(
      all
        ? current
        : [
            ...current,
            ...ids
              .filter((id) => !store.isSelected({ type: "file", id }))
              .map((id) => ({ type: "file" as const, id })),
          ],
    );
  }, []);

  const deleteSelected = useCallback(
    (chosen: readonly Item[]) => {
      // A live photo asks whether its video part goes too; the video is hidden here, so it is not in the list.
      void chooseLiveParts(chosen).then((list) => {
        useSelectionStore.getState().clearSelection();
        const ids = list.map((item) => item.id);
        // An undo brings them back on the server once the queued restore is sent: the window reloads then (changed waits for it).
        void trashItems(list, () => usePhotosContextStore.getState().changed(), ["photo", "photos"], (back) => timeline.restoreItems(back)).then((ok) => {
          if (!ok) return;
          timeline.removeItems(ids);
          usePhotosContextStore.getState().countsChanged();
        });
      });
    },
    [timeline],
  );
  const photoCommands = useMemo(
    () => ({
      ...commands,
      trash: deleteSelected,
      download: (list: readonly Item[]) => void chooseLiveDownload(list).then((full) => downloadItems(full)),
    }),
    [commands, deleteSelected],
  );

  return {
    selected,
    selecting,
    starred,
    selectedItems,
    dragItems,
    onSelect,
    onOpen,
    onToggleStar,
    onToggleDay,
    photoCommands,
  };
}
