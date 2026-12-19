/**
 * @file AlbumView.tsx
 * @description An album at `/i/$id`: its photos in justified rows with the sort control (taken, added, manual) and "Show on map" (the map limited to the album), "Download" (a manual album as one zip, after a confirm step that names its size), selection with the timeline's pill (Favorite, Add to album, Set location, Download, Delete) plus the album's own "Use as cover" and "Remove from album", drag to reorder in manual order, and for a smart album its rules and "Edit rules". Deleted photos drop out at once and come back in their places on Undo.
 *
 * Used by: the item view slot of the `album` type.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toastError, toastSuccess } from "@frameer/components";
import { editAlbum, setAlbumCover, type AlbumSort } from "@/api/albumsApi";
import { AppLink } from "@frameer/shell/AppLink";
import { mapHref } from "../map/mapSearch";
import { ItemGlyph } from "@/items/ItemGlyph";
import { stageScroll } from "@frameer/shell/stageScroll";
import { STAGE_SCROLL_PT18 } from "@/lib/stageScroll";
import { useAlbumUiStore } from "@/stores/albumUiStore";
import { useItemsStore } from "@/stores/itemsStore";
import { useStageText } from "@/stores/stageStatsStore";
import { AlbumGrid } from "./AlbumGrid";
import { AlbumRulesEditor } from "./AlbumRulesEditor";
import { removeFromAlbum } from "@/items/albums/albumActions";
import { albumName, albumStatusText, countText, downloadQuestion } from "@/items/albums/albumFacts";
import { downloadAlbum } from "@/api/downloadApi";
import { LineIcon } from "@frameer/icons/LineIcon";
import { useShareDialogStore } from "@/stores/shareDialogStore";
import { useConfirmStore } from "@frameer/stores/confirmStore";
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { useAlbumItems } from "./useAlbumItems";
import { useAlbumFigures } from "@/items/albums/useAlbumFigures";
import { DriftSelect, ArrowUpDown, Download, MapPin, ZoomIn } from "@/items/icons/lucide";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { MenuList, type MenuEntry } from "@/items/ui/MenuList";
import { anchorOf, type PanelAnchor } from "@/items/ui/anchor";
import { useStageTools, type StageTool } from "@frameer/shell/stageTools";
import { SIZE_STEPS, isSize, readStoredSize, storeSize, type PhotoSize } from "@/lib/photosSize";
import { useSelectionStore } from "@/stores/selectionStore";
import { SelectionPill, type OwnSelectionAction } from "@/items/SelectionPill";
import { useItemCommands } from "@/items/actions/useItemCommands";
import { downloadItems, trashItems } from "@/items/actions/operations";
import { useAlbumPickerStore } from "@/stores/albumPickerStore";
import { useLocationStore } from "@/stores/locationStore";
import { usePhotosContextStore } from "@/stores/photosContextStore";
import type { Item } from "@/items/types";
import { chooseLiveDownload, chooseLiveParts } from "../liveDelete";

const SORT_LABELS: Record<AlbumSort, string> = {
  taken: "Date taken",
  added: "Date added",
  manual: "Manual order",
};

/** On a phone the controls are icons in 44 px circles; the words stay for a screen reader. */
// On a phone the controls share one row as labelled 44 px pills with a short word ("Map"), not four bare icon circles.
const ICON = "max-md:h-11 max-md:min-w-0 max-md:flex-1 max-md:justify-center max-md:px-2";
const LABEL = "max-md:hidden";
const SHORT = "md:hidden";
const BUTTON =
  "h-8 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[13px] font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50";

export function AlbumView({ itemId }: { itemId: string }) {
  const album = useItemsStore((s) => s.byId[itemId]);
  const [sortChoice, setSortChoice] = useState<AlbumSort | undefined>(undefined);
  const data = useAlbumItems(itemId, sortChoice);
  // The shared selection store, like the timeline: a long press on a phone tile (and the sweep after it) selects here too.
  const selectedMap = useSelectionStore((s) => s.selected);
  const selectMode = useSelectionStore((s) => s.selectionMode);
  const selected = useMemo<ReadonlySet<string>>(() => new Set(Object.keys(selectedMap).filter((k) => k.startsWith("file:")).map((k) => k.slice(5))), [selectedMap]);
  const [size, setSizeState] = useState<PhotoSize>(readStoredSize);
  const [sortAnchor, setSortAnchor] = useState<PanelAnchor | null>(null);
  const editing = useAlbumUiStore((s) => s.editing[itemId] === true);
  const scrollRef = useRef<HTMLElement>(null);

  // The status line counts this album's photos, not the workspace's items: "236 photos · 12 videos · 1.2 GB" from the
  // server's figures (they cover the whole album, not just the loaded page), else what is loaded so far.
  const photoCount = data.items.length;
  const more = data.hasMore;
  const figures = useAlbumFigures(album?.workspace, itemId, `${photoCount}|${more}`);
  useStageText(
    figures
      ? albumStatusText(figures.count, figures.videos, figures.capped, figures.bytes)
      : `${photoCount.toLocaleString()}${more ? "+" : ""} ${photoCount === 1 && !more ? "photo" : "photos"}`,
  );

  const info = data.album;
  const manual = info?.kind === "manual";
  const sort = sortChoice ?? (info?.sort === "" ? "taken" : info?.sort) ?? "taken";
  const clear = useCallback(() => useSelectionStore.getState().clearSelection(), []);
  const toggle = useCallback((item: { id: string }) => useSelectionStore.getState().toggle({ type: "file", id: item.id }), []);
  useEffect(() => {
    useSelectionStore.getState().setVisible("album", data.items.map((item) => ({ type: "file" as const, id: item.id })));
  }, [data.items]);
  useEffect(() => () => useSelectionStore.getState().clearSelection(), []);
  const chooseSize = useCallback((next: PhotoSize) => {
    setSizeState(next);
    storeSize(next);
  }, []);
  const tools = useMemo<StageTool[]>(
    () => [
      { id: "size", label: "Photo size", icon: ZoomIn, slider: { steps: SIZE_STEPS, value: size, onChange: (v) => isSize(v) && chooseSize(v) }, onClick: () => undefined },
      { id: "select", label: "Select", icon: DriftSelect, pill: true, pillIcon: true, active: selectMode, onClick: () => useSelectionStore.getState().setSelectionMode(!selectMode) },
    ],
    [size, selectMode, chooseSize],
  );
  useStageTools(tools);

  const moveBefore = useCallback(
    (id: string, before: string) => {
      data.moveLocally(id, before);
      editAlbum(itemId, { moveBefore: { id, before } }).catch(() => {
        toastError("Could not change the order");
        data.reload();
      });
    },
    [data, itemId],
  );

  const chosen = useMemo(() => data.items.filter((item) => selected.has(item.id)), [data.items, selected]);
  const commands = useItemCommands();
  const { removeLocally, reload: reloadItems } = data;
  // The timeline's own Delete and Download: a live photo asks about its video part; deleted photos leave the grid at once.
  const photoCommands = useMemo(
    () => ({
      ...commands,
      trash: (list: readonly Item[]) =>
        void chooseLiveParts(list).then((parts) => {
          useSelectionStore.getState().clearSelection();
          const putBack = removeLocally(parts.map((item) => item.id));
          void trashItems(parts, undefined, ["photo", "photos"], putBack).then((ok) => {
            if (!ok) reloadItems();
            else usePhotosContextStore.getState().countsChanged();
          });
        }),
      download: (list: readonly Item[]) => void chooseLiveDownload(list).then((full) => downloadItems(full)),
    }),
    [commands, removeLocally, reloadItems],
  );

  if (!album) return <p className="px-6 pt-6 text-sm text-[var(--ink-2)]">Opening the album…</p>;
  const name = albumName(album);
  const reload = () => {
    clear();
    data.reload();
  };
  const setCover = async () => {
    const photo = chosen[0];
    if (!photo) return;
    try {
      await setAlbumCover(itemId, photo.id);
      toastSuccess("Cover changed");
      clear();
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not change the cover");
    }
  };

  // The confirm step names what is coming ("Download 248 photos · 1.2 GB?") because a big album is a long download.
  const askDownload = () =>
    useConfirmStore.getState().requestConfirm({
      title: downloadQuestion(figures?.count ?? photoCount, figures?.capped ?? more, figures?.bytes ?? 0),
      message: "The photos arrive as one zip named after the album.",
      confirmLabel: "Download",
      onConfirm: () => downloadAlbum(itemId),
    });

  const own: OwnSelectionAction[] = [
    // A cover is one photo: offered only then, so a bigger selection's pill stays as wide as the timeline's.
    ...(chosen.length === 1 ? [{ id: "cover", label: "Use as cover", icon: "cover" as const, onClick: () => void setCover() }] : []),
    ...(manual ? [{ id: "remove", label: "Remove from album", icon: "minus" as const, row: true, onClick: () => void removeFromAlbum(album, [...selected], reload) }] : []),
  ];

  return (
    // The pill floats over the foot of the stage like the timeline's, outside the scroller so it does not scroll away.
    <div className="relative h-full">
      <section
        ref={scrollRef}
        {...stageScroll}
        aria-labelledby="stage-title"
        data-testid="album-view"
        className={`h-full overflow-y-auto overflow-x-hidden pb-28 ${STAGE_SCROLL_PT18}`}
      >
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-3 px-6 pb-3 max-md:px-3">
          <ItemGlyph item={album} size="lg" />
          <div className="min-w-0 flex-1 max-md:basis-[calc(100%-70px)]">
            <h1 id="stage-title" className="m-0 truncate text-[30px] font-bold tracking-[-0.025em] text-[var(--ink)] max-md:line-clamp-2 max-md:whitespace-normal max-md:break-words max-md:text-[26px] max-md:leading-[1.15]">
              {name}
            </h1>
            <p className="m-0 text-[13px] text-[var(--ink-2)]" data-testid="album-subtitle">
              {info?.kind === "smart" ? album.excerpt : "Album"}
              {data.items.length > 0 ? ` · ${countText(data.items.length, data.hasMore)}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2 max-md:basis-full md:contents" data-testid="album-controls">
            {manual ? (
              <button
                type="button"
                aria-label={`Sort photos, ${SORT_LABELS[sort]}`}
                aria-haspopup="menu"
                title="Sort photos"
                onClick={(event) => setSortAnchor(anchorOf(event.currentTarget))}
                className={`${BUTTON} ${ICON} inline-flex items-center gap-1.5`}
              >
                <ArrowUpDown size={16} />
                <span className={LABEL}>{SORT_LABELS[sort]}</span>
                <span className={SHORT}>Sort</span>
              </button>
            ) : null}
            {data.items.length > 0 ? (
              <AppLink href={mapHref({ album: itemId })} aria-label="Show on map" title="Show on map" className={`${BUTTON} ${ICON} inline-flex items-center gap-1.5 no-underline`}>
                <MapPin size={16} />
                <span className={LABEL}>Show on map</span>
                <span className={SHORT}>Map</span>
              </AppLink>
            ) : null}
            <button type="button" aria-label="Share" title="Share" onClick={() => useShareDialogStore.getState().open(album)} className={`${BUTTON} ${ICON} inline-flex items-center gap-1.5`}>
              <LineIcon name="share" size={16} inherit />
              <span className={LABEL}>Share</span>
            </button>
            {manual && data.items.length > 0 ? (
              <button type="button" aria-label="Download" title="Download" onClick={askDownload} className={`${BUTTON} ${ICON} inline-flex items-center gap-1.5`}>
                <Download size={16} />
                Download
              </button>
            ) : null}
            {info?.kind === "smart" && !editing ? (
              <button type="button" onClick={() => useAlbumUiStore.getState().startEdit(itemId)} className={BUTTON}>
                Edit rules
              </button>
            ) : null}
          </div>
        </div>
        {sortAnchor ? (
          <FloatingPanel anchor={sortAnchor} onClose={() => setSortAnchor(null)} label="Sort photos" role="menu">
            <MenuList
              entries={(Object.keys(SORT_LABELS) as AlbumSort[]).map<MenuEntry>((key) => ({ id: key, label: SORT_LABELS[key], checked: sort === key, onSelect: () => setSortChoice(key) }))}
              onDone={() => setSortAnchor(null)}
            />
          </FloatingPanel>
        ) : null}

        {editing && info ? (
          <AlbumRulesEditor
            albumId={itemId}
            info={info}
            onDone={(saved) => {
              useAlbumUiStore.getState().stopEdit(itemId);
              if (saved) setTimeout(data.reload, 400);
            }}
          />
        ) : null}

        <div className="px-6 max-md:px-3">
          {data.failed && data.items.length === 0 ? (
            <p role="alert" className="py-10 text-center text-sm text-[var(--ink-2)]">
              Could not open this album. Check your connection.
            </p>
          ) : !data.loading && data.items.length === 0 ? (
            <EmptyState kind="photos" testId="album-empty" title={manual ? "No photos yet" : "Nothing matches yet"}>
              {manual ? "Select photos in Photos and choose Add to album." : "Photos show up here as soon as they fit the rules."}
            </EmptyState>
          ) : (
            <AlbumGrid
              items={data.items}
              scrollRef={scrollRef}
              selected={selected}
              selecting={selected.size > 0 || selectMode}
              size={size}
              onSelect={toggle}
              onMoveBefore={manual && sort === "manual" ? moveBefore : undefined}
              hasMore={data.hasMore}
              onLoadMore={data.loadMore}
            />
          )}
        </div>

      </section>
      <SelectionPill
        photos
        items={chosen}
        commands={photoCommands}
        own={own}
        onAddToAlbum={(list) => useAlbumPickerStore.getState().request(list, clear)}
        onSetLocation={(list) => useLocationStore.getState().ask(list.map((item) => item.id), clear)}
        onClear={clear}
      />
    </div>
  );
}
