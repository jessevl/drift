/**
 * @file CellSheet.tsx
 * @description The sheet under (or, on a phone, over) the map for one cell or place: its name, how many photos, the dates, "Open in timeline" and "Save as smart album", close, and the photos as justified rows drawn by PhotosRow (the timeline's own rows, so tiles, hearts, selection circles and drag behave the same). A cell is a bounding box; a place from the list is its key.
 * Used by: MapPage.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { X } from "@/items/icons/lucide";
import { SelectionPill } from "@/items/SelectionPill";
import { downloadItems, trashItems } from "@/items/actions/operations";
import { useItemCommands } from "@/items/actions/useItemCommands";
import { useAlbumPickerStore } from "@/stores/albumPickerStore";
import { useLocationStore } from "@/stores/locationStore";
import { fetchGeoList, type BBox, type GeoList, type MapFilters } from "@/api/mapApi";
import { useElementWidth } from "@/items/children/useElementWidth";
import type { Item } from "@/items/types";
import { useItemStateStore } from "@/stores/itemStateStore";
import { usePhotosContextStore, type MapReturn } from "@/stores/photosContextStore";
import { useSelectionStore } from "@/stores/selectionStore";
import { useWithoutTrashed } from "@/stores/trashedHereStore";
import { dateRangeLabel, photoCount } from "./mapModel";
import { PhotosRow, type RowHandlers } from "../PhotosRow";
import { justifiedRows } from "../rowsModel";
import { BAR_MATERIAL } from "../surface";

export interface SheetTarget {
  /** A name to show until the server's arrives (a place of the list). */
  title: string;
  /** The cell's box for the list; null for a place of the list, which is asked for by its key. */
  box: BBox | null;
  place?: string;
  /** Where the photos are, for "Save as smart album" (the cell's box, or the place's). */
  region: BBox;
  /** The cluster or place the sheet belongs to, which its marker or row shows as current. */
  key: string;
}

const NO_PLACES = { ofDay: () => "", ofMonth: () => "" };
const PILL =
  "h-8 flex-none cursor-pointer rounded-full border border-[var(--line-2)] bg-transparent px-3 text-[13px] text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

export function CellSheet({
  workspace,
  target,
  filters,
  onClose,
  onTimeline,
  onSmartAlbum,
  onChanged,
  returnTo,
}: {
  workspace: string;
  target: SheetTarget;
  filters: MapFilters;
  onClose: () => void;
  onTimeline: (list: GeoList) => void;
  onSmartAlbum: (list: GeoList, target: SheetTarget) => void;
  /** Photos were deleted or given a new position: the map reloads. */
  onChanged: () => void;
  /** The map as it is now, kept when a photo opens in Quick Look so closing it comes back here. */
  returnTo: () => MapReturn;
}) {
  // The answer is kept with the request it answers, so a new request shows "Loading…" without a reset inside an effect.
  const [answer, setAnswer] = useState<{ key: string; list: GeoList | null } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const width = useElementWidth(scroller, 560);
  const filterKey = JSON.stringify(filters);
  const [reload, setReload] = useState(0);
  const commands = useItemCommands();

  const requestKey = `${target.key}|${filterKey}|${reload}`;
  useEffect(() => {
    let live = true;
    const f = { ...(JSON.parse(filterKey) as MapFilters), ...(target.place ? { place: target.place } : {}) };
    fetchGeoList(workspace, target.box, f).then(
      (result) => live && setAnswer({ key: requestKey, list: result }),
      () => live && setAnswer({ key: requestKey, list: null }),
    );
    return () => {
      live = false;
    };
  }, [workspace, target, filterKey, requestKey]);
  const current = answer?.key === requestKey ? answer : null;
  const list = current?.list ?? null;
  const failed = current !== null && current.list === null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !useSelectionStore.getState().selectionMode) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const items = useWithoutTrashed(useMemo(() => list?.items ?? [], [list]));
  const rows = useMemo(() => justifiedRows(items, width, 96), [items, width]);
  const { handlers, selectedItems } = useSheetHandlers(items, returnTo);
  const changed = useCallback(() => {
    setReload((n) => n + 1);
    onChanged();
  }, [onChanged]);
  const photoCommands = useMemo(
    () => ({
      ...commands,
      trash: (photos: readonly Item[]) => {
        useSelectionStore.getState().clearSelection();
        void trashItems(photos, changed).then((ok) => ok && changed());
      },
      download: (photos: readonly Item[]) => void downloadItems(photos),
    }),
    [commands, changed],
  );
  const title = list?.place || target.title || "Photos here";
  const sub = list ? [photoCount(list.count), dateRangeLabel(list.from, list.to)].filter(Boolean).join(" · ") : "";

  return (
    <section
      aria-label={`${title}${list ? `, ${photoCount(list.count)}` : ""}`}
      data-testid="cell-sheet"
      className={`absolute inset-x-4 bottom-[30px] z-10 mx-auto flex max-w-[640px] max-h-[min(48%,340px)] flex-col gap-2.5 rounded-[18px] ${BAR_MATERIAL} px-4 py-3.5 shadow-[var(--shadow-float)] max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[58%] max-md:rounded-b-none max-md:px-3.5 max-md:pb-3`}
    >
      <span aria-hidden="true" className="mx-auto hidden h-[5px] w-10 flex-none rounded-[3px] bg-[var(--line-2)] max-md:block" />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex min-w-[180px] flex-1 flex-col">
          <h2 className="m-0 text-[15px] font-semibold text-[var(--ink)] max-md:text-[17px]">{title}</h2>
          <span className="text-[12.5px] tabular-nums text-[var(--ink-2)]">{sub || (failed ? "Could not load these photos" : "Loading…")}</span>
        </div>
        <button type="button" disabled={!list || list.count === 0} onClick={() => list && onTimeline(list)} className={`${PILL} max-md:hidden`}>
          Open in timeline
        </button>
        <button type="button" disabled={!list || list.count === 0} onClick={() => list && onSmartAlbum(list, target)} className={`${PILL} max-md:hidden`}>
          Save as smart album
        </button>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="flex h-8 w-8 flex-none cursor-pointer items-center justify-center rounded-[10px] border-0 bg-transparent text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      <div ref={scroller} role="grid" aria-label="Photos in this place" className="flex min-h-0 flex-col overflow-y-auto overflow-x-hidden pb-7 [mask-image:linear-gradient(to_bottom,#000_calc(100%-28px),transparent)] [scrollbar-width:none]">
        {rows.map((row) => (
          <div key={row.key} style={{ height: row.height }} className="flex-none">
            <PhotosRow row={row} handlers={handlers} />
          </div>
        ))}
      </div>
      <SelectionPill
        photos
        items={selectedItems}
        commands={photoCommands}
        onAddToAlbum={(photos) => useAlbumPickerStore.getState().request(photos, () => useSelectionStore.getState().clearSelection())}
        onSetLocation={(photos) =>
          useLocationStore.getState().ask(photos.map((p) => p.id), () => {
            useSelectionStore.getState().clearSelection();
            changed();
          })
        }
        onClear={() => useSelectionStore.getState().clearSelection()}
      />
    </section>
  );
}

/** What PhotosRow needs of a list that is not the timeline: selection in the shared store, hearts, and Quick Look stepping through the cell. */
function useSheetHandlers(items: readonly Item[], returnTo: () => MapReturn): { handlers: RowHandlers; selectedItems: Item[] } {
  const selectedMap = useSelectionStore((s) => s.selected);
  const selecting = useSelectionStore((s) => s.selectionMode);
  const states = useItemStateStore((s) => s.byItem);
  const selected = useMemo(() => new Set(Object.keys(selectedMap).filter((k) => k.startsWith("file:")).map((k) => k.slice(5))), [selectedMap]);
  const starred = useMemo(() => new Set(Object.values(states).filter((s) => s.starred).map((s) => s.item)), [states]);
  const selectedItems = useMemo(() => items.filter((item) => selected.has(item.id)), [items, selected]);

  useEffect(() => {
    useSelectionStore.getState().setVisible("photos", items.map((item) => ({ type: "file" as const, id: item.id })));
  }, [items]);
  useEffect(() => () => useSelectionStore.getState().clearSelection(), []);

  const onSelect = useCallback((item: Item, event: MouseEvent) => {
    const store = useSelectionStore.getState();
    const ref = { type: "file" as const, id: item.id };
    if (event.shiftKey && store.anchor) store.selectRange(store.anchor, ref);
    else store.toggle(ref);
  }, []);
  const onOpen = useCallback((item: Item) => usePhotosContextStore.getState().openFrom(items, item.id, returnTo()), [items, returnTo]);
  const onToggleStar = useCallback((item: Item) => {
    void useItemStateStore.getState().setFlag(item.id, "starred", !useItemStateStore.getState().byItem[item.id]?.starred);
  }, []);
  const handlers: RowHandlers = {
    selected,
    starred,
    selecting,
    tabStopId: items[0]?.id ?? null,
    onOpen,
    onSelect,
    onToggleStar,
    dragItems: (item) => (selected.has(item.id) ? selectedItems : [item]),
    onToggleDay: () => undefined,
    onChooseCard: () => undefined,
    places: NO_PLACES,
  };
  return { handlers, selectedItems };
}
