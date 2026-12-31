/**
 * @file PhotosView.tsx
 * @description The Photos view: every photo and video of the workspace on a timeline by capture date. Four grouping levels (Years, Months, Days, All) and five photo sizes, justified rows that keep each photo's aspect ratio, sticky day headers, a right-edge date scrubber, its controls in the docked bar (Photo size slider, a Group pill, Filter, Select, More) or, on a phone, in the line under the bar and its View sheet (PhotosPhoneBar), where the photos run edge to edge, selection with a floating pill, and a Memories row of story cards, and place names on day headers and month cards. Only the rows in view (plus a little overscan) are in the DOM, and the date at the top of the viewport survives zoom and size changes.
 *
 * Used by: the `/drive/photos` route and, behind Quick Look, FileQuickLookRoute.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearch } from "@tanstack/react-router";
import type { MediaFilter } from "@/api/mediaApi";
import { SelectionPill } from "@/items/SelectionPill";
import { useAlbumPickerStore } from "@/stores/albumPickerStore";
import { useItemCommands } from "@/items/actions/useItemCommands";
import { stageScroll } from "@frameer/shell/stageScroll";
import {
  MEMORIES_HREF,
  photosHref,
  parsePhotosSearch,
  readStoredZoom,
  storeZoom,
  type Zoom,
} from "@/lib/photosZoom";
import { readStoredSize, stepSize, storeSize, type PhotoSize } from "@/lib/photosSize";
import { useLocationStore } from "@/stores/locationStore";
import { useSelectionStore, type ItemRef } from "@/stores/selectionStore";
import { useStageText } from "@/stores/stageStatsStore";
import { usePhotosContextStore } from "@/stores/photosContextStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { DateScrubber } from "./DateScrubber";
import { usePhotosBoxSelection } from "./usePhotosBoxSelection";
import { PhoneScrubber } from "./PhoneScrubber";
import { PhotosSearch } from "./PhotosSearch";
import { usePhotosSearch } from "./usePhotosSearch";
import { usePictureHits } from "@/items/photoPictures";
import { mediaSearchOf, photoQueryHref, pictureWords, type PhotoQuery } from "@/items/photoQuery";
import { useAiFeature } from "@/stores/compassStore";
import { useSearchButton } from "./useSearchButton";
import { MemoriesRow } from "./MemoriesRow";
import { AlbumMatches } from "./AlbumMatches";
import { PeopleNotice } from "./people/PeopleNotice";
import { memoryHref } from "./memoryHrefs";
import { PhotosEmpty, PhotosFailed, PhotosNoFolder, PhotosRetryNote } from "./PhotosNotices";
import { PhotosRow, type RowHandlers } from "./PhotosRow";
import { PhotosSkeleton } from "./PhotosSkeleton";
import { StickyDay } from "./StickyDay";
import { localTaken, monthLabel, summaryLine } from "./photoFacts";
import { usePhotosTools } from "./usePhotosTools";
import {
  periodEnd,
  rowIndexOfPeriodStart,
  type Card,
} from "./rowsModel";
import { buildScrubber } from "./scrubberModel";
import { useMediaSummary } from "./useMediaSummary";
import { useMemories, useMemoriesPending } from "./useMemories";
import { useReturnFocus } from "./useReturnFocus";
import { windowCovers, useTimeline } from "./useTimeline";
import { usePhotosGeometry } from "./usePhotosGeometry";
import { usePhotosKeyboard } from "./usePhotosKeyboard";
import { usePhotosSelection } from "./usePhotosSelection";
import { ThumbnailsNotice } from "./ThumbnailsNotice";
import { useNewThumbnails } from "./useNewThumbnails";
import { useReloadOnPhotosChange } from "./useReloadOnPhotosChange";
import { useIsMobile } from "@frameer/shell/useShellMode";
import { ensurePhotosFolder } from "@/items/photosFolder";
import { usePhotoFoldersStore, watchPhotoFolders } from "@/stores/photoFoldersStore";
import { pickAndUpload } from "@/features/drive/upload/pickFiles";
import { PhotosPhoneBar } from "./PhotosPhoneBar";
import { headerUnderSticky, stickyDayOf } from "./stickyDay";
import { photoAnchorAt, useZoomGestures, type ZoomPoint } from "./useZoomGestures";

/** The height of the sticky day bar: a day header whose top is this close to the top of the list is covered by it. */
const STICKY_DAY_PX = 40;

export function PhotosView({
  behindQuickLook = false,
}: {
  behindQuickLook?: boolean;
}) {
  const router = useRouter();
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const urlSearch = parsePhotosSearch(
    useSearch({ strict: false }) as Record<string, unknown>,
  );
  const contextFilter = usePhotosContextStore((s) => s.filter);
  const contextQuery = usePhotosContextStore((s) => s.query);
  const contextPerson = usePhotosContextStore((s) => s.person);
  const contextPicture = usePhotosContextStore((s) => s.byPicture);
  const query = behindQuickLook ? contextQuery : (urlSearch.q ?? "");
  const person = behindQuickLook ? contextPerson : (urlSearch.person ?? null);
  const picturesWanted = behindQuickLook ? contextPicture : urlSearch.pic !== false;
  const filter: MediaFilter = behindQuickLook
    ? contextFilter
    : (urlSearch.filter ?? "all");
  const [zoom, setZoomState] = useState<Zoom>(() =>
    behindQuickLook
      ? usePhotosContextStore.getState().zoom
      : (urlSearch.zoom ?? readStoredZoom()),
  );
  // Back and forward change the link's zoom: follow it.
  useEffect(() => {
    if (!behindQuickLook && urlSearch.zoom && urlSearch.zoom !== zoom)
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing state from the link
      setZoomState(urlSearch.zoom);
    // Only a change of the link matters here; the zoom state is the other direction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSearch.zoom, behindQuickLook]);
  useEffect(() => {
    if (!behindQuickLook)
      usePhotosContextStore.getState().setView(filter, zoom, query, { person, byPicture: picturesWanted });
  }, [behindQuickLook, filter, zoom, query, person, picturesWanted]);

  const [size, setSizeState] = useState<PhotoSize>(readStoredSize);
  // A phone has no docked bar: one line under the header says where you are and opens the View sheet.
  const phone = useIsMobile();
  const cardLevel = zoom === "months" || zoom === "years";

  // One query with the palette's Photos scope (items/photoQuery.ts): the words, the filter, a person and By
  // picture. The photos the picture search finds (Compass) join the word matches once it answers.
  const photoQuery = useMemo<PhotoQuery>(() => ({ text: query, show: filter, person, byPicture: picturesWanted }), [query, filter, person, picturesWanted]);
  const picturesOn = useAiFeature("pictures");
  const byPicture = usePictureHits(workspace, pictureWords(photoQuery), picturesOn)?.length ?? 0;
  const mediaSearch = useMemo(() => mediaSearchOf(photoQuery, byPicture > 0 ? "add" : "none"), [photoQuery, byPicture]);
  const timeline = useTimeline(workspace, mediaSearch);
  const summary = useMediaSummary(workspace, mediaSearch);
  const memories = useMemories(behindQuickLook ? null : workspace);
  const commands = useItemCommands();
  const items = timeline.items;
  const search = usePhotosSearch(photoQuery, zoom, !behindQuickLook);
  // The open search field takes the line's place.
  const phoneBar = phone && !search.open;
  const newestLoaded = timeline.newerCursor === null;
  const oldestLoaded = timeline.olderCursor === null;

  const {
    scrollRef, headRef, attachList, width, scrollMargin, rows, starts, listHeight, visible, places, listY, topAt, currentMonth, topRowNow, scrollToRow, pendingRef,
  } = usePhotosGeometry({
    workspace, zoom, size, items, months: summary.months, newestLoaded, oldestLoaded, busy: timeline.busy, phone, phoneBar,
  });

  // ---- zoom --------------------------------------------------------------------------------------------------------
  const chooseZoom = useCallback(
    (next: Zoom, anchor?: string) => {
      if (behindQuickLook || next === zoom) return;
      const at = anchor ?? topAt;
      const denseLevel = next === "days" || next === "all";
      if (
        at &&
        denseLevel &&
        !windowCovers(items, at, newestLoaded, oldestLoaded)
      )
        timeline.jump(
          anchor && anchor.length <= 7 ? anchor : at.slice(0, anchor ? 7 : 10),
        );
      pendingRef.current = at ? { at } : null;
      setZoomState(next);
      storeZoom(next);
      router.history.replace(photoQueryHref(photoQuery, next));
    },
    [
      behindQuickLook,
      photoQuery,
      zoom,
      topAt,
      items,
      newestLoaded,
      oldestLoaded,
      timeline,
      router,
      pendingRef,
    ],
  );
  // ---- photo size: the same place-keeping as a zoom change --------------------------------------------------------
  const chooseSize = useCallback(
    (next: PhotoSize, at?: ZoomPoint) => {
      if (next === size) return;
      // A pinch or Ctrl + wheel keeps the photo under the fingers where it is; the slider keeps the date at the top.
      const photo = photoAnchorAt(scrollRef.current, at);
      if (topAt || photo) pendingRef.current = { at: topAt, ...(photo ? { photo } : {}) };
      setSizeState(next);
      storeSize(next);
    },
    [size, topAt, pendingRef, scrollRef],
  );
  const onSizeStep = useCallback(
    (direction: "bigger" | "smaller", at?: ZoomPoint) => {
      // The cards of a phone have one size, so a pinch there has nothing to change.
      if (phone && cardLevel) return;
      chooseSize(stepSize(size, direction), at);
    },
    [chooseSize, size, phone, cardLevel],
  );
  useZoomGestures(scrollRef, onSizeStep);

  const chooseCard = useCallback(
    (card: Card) => {
      const at = periodEnd(card.period);
      if (card.kind === "year") chooseZoom("months", at);
      else chooseZoom("days", at);
    },
    [chooseZoom],
  );

  const changeFilter = useCallback(
    (next: MediaFilter) => {
      if (next === filter) return;
      pendingRef.current = { at: "latest" };
      router.history.push(photosHref(next, zoom));
    },
    [filter, zoom, router, pendingRef],
  );

  // ---- loading more and covers -------------------------------------------------------------------------------------
  const first = visible[0]?.index ?? 0;
  const last = visible[visible.length - 1]?.index ?? -1;
  useEffect(() => {
    if (zoom !== "days" && zoom !== "all") return;
    if (last >= rows.length - 10) timeline.loadOlder();
    // The real top row, not the virtualizer's trailing one: right after photos were added above, that one would still say "at the top" and load pages until the whole timeline sat above the reader.
    if (first <= 3 && topRowNow() <= 6) timeline.loadNewer();
  }, [zoom, first, last, rows.length, timeline, topRowNow]);
  const { ensureCovers } = summary;
  useEffect(() => {
    if (zoom !== "months" && zoom !== "years") return;
    const months: string[] = [];
    for (const v of visible) {
      const row = rows[v.index];
      if (row?.kind !== "cards") continue;
      for (const card of row.cards) {
        if (card.kind === "month") months.push(card.period);
        else {
          const newest = summary.months.find((m) =>
            m.month.startsWith(card.period),
          );
          if (newest) months.push(newest.month);
        }
      }
    }
    ensureCovers(months);
  }, [zoom, visible, rows, summary.months, ensureCovers]);

  // ---- scrubber ----------------------------------------------------------------------------------------------------
  const scrubber = useMemo(
    () => buildScrubber(summary.months),
    [summary.months],
  );
  const jumpToMonth = useCallback(
    (month: string) => {
      if (timeline.busy) return; // one request in flight
      const at = periodEnd(month);
      if (
        (zoom === "days" || zoom === "all") &&
        !items.some((item) => localTaken(item).startsWith(month))
      ) {
        pendingRef.current = { at };
        timeline.jump(month);
      } else scrollToRow(rowIndexOfPeriodStart(rows, month));
    },
    [timeline, zoom, items, rows, scrollToRow, pendingRef],
  );
  const backToLatest = () => {
    pendingRef.current = { at: "latest" };
    timeline.backToLatest();
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const {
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
  } = usePhotosSelection({ items, filter, timeline, summary, commands });

  useReloadOnPhotosChange(summary, timeline, topAt);
  const onScreen = visible.flatMap((v) => {
    const row = rows[v.index];
    return row?.kind === "tiles" ? row.items : [];
  });
  const thumbnailsLeft = useNewThumbnails(behindQuickLook ? null : workspace, onScreen, timeline.patchItem);
  // The owner may change the Photos folders from another window: reload the timeline and the counts when the server says so.
  useEffect(() => (workspace && !behindQuickLook ? watchPhotoFolders(workspace, () => usePhotosContextStore.getState().changed()) : undefined), [workspace, behindQuickLook]);

  // ---- box selection: a drag from the gaps and margins ---------------------------------------------------------------
  const base = useRef<ItemRef[]>([]);
  const { box, handlers: boxHandlers } = usePhotosBoxSelection({
    scrollRef,
    onStart: () => {
      base.current = useSelectionStore.getState().getSelected();
    },
    onSelect: (ids, additive) => {
      const wanted = new Set(ids);
      const refs = items.filter((item) => wanted.has(item.id)).map((item) => ({ type: "file" as const, id: item.id }));
      useSelectionStore.getState().setSelection(additive ? [...base.current, ...refs.filter((r) => !base.current.some((b) => b.id === r.id))] : refs);
    },
    onClear: () => useSelectionStore.getState().clearSelection(),
  });

  // ---- the docked bar's tools and the status line ------------------------------------------------------------------
  // Stable, so the tools are registered once per change of state rather than on every render.
  const onToggleSelect = useCallback(
    () => useSelectionStore.getState().setSelectionMode(!selecting),
    [selecting],
  );
  useSearchButton(!behindQuickLook, search.openSearch);
  const toolMenu = usePhotosTools({
    zoom,
    onZoom: chooseZoom,
    size,
    onSize: chooseSize,
    filter,
    onFilter: changeFilter,
    selecting,
    onToggleSelect,
    onSearch: search.openSearch,
    searching: search.open,
    enabled: !behindQuickLook,
    phone,
    onGo: (href) => router.history.push(href),
  });
  // The status line counts the photos and videos here, never the workspace's items.
  const found = query !== "" || person !== null;
  const countText = (bytes: number) => (!found ? summaryLine(filter, summary.total, summary.videos, bytes) : summary.ready ? `${summary.total.toLocaleString()} found` : "");
  useStageText(behindQuickLook ? null : countText(summary.bytes));

  const { onKeyDown, focusPhoto, tabStopId } = usePhotosKeyboard({
    rows, items, scrollRef, visible, scrollToRow, selectedCount: selected.size, zoom, chooseZoom, onSizeStep, onToggleStar, onTrash: photoCommands.trash, selectedItems,
  });

  // ---- returning from Quick Look ------------------------------------------------------------------------------------
  useReturnFocus({
    zoom,
    rows,
    items,
    timeline,
    newestLoaded,
    oldestLoaded,
    behindQuickLook,
    focusPhoto,
    scrollToRow,
  });

  // ---- render ------------------------------------------------------------------------------------------------------
  const handlers: RowHandlers = {
    selected,
    starred,
    selecting,
    tabStopId,
    onOpen,
    onSelect,
    onToggleStar,
    dragItems,
    onToggleDay,
    onChooseCard: chooseCard,
    places,
    bleed: phone,
  };
  const memoriesPending = useMemoriesPending(behindQuickLook ? null : workspace);
  const firstLoad = (timeline.loading && items.length === 0) || memoriesPending;
  // Nothing is chosen and there is no Photos folder: the section says so instead of an empty timeline.
  const photoFolders = usePhotoFoldersStore();
  const noFolder = photoFolders.loaded && photoFolders.workspace === workspace && photoFolders.folders.length === 0 && filter === "all" && items.length === 0 && !firstLoad;
  const uploadToPhotos = () => pickAndUpload("files", ensurePhotosFolder);
  const empty =
    !firstLoad &&
    !timeline.failed &&
    (cardLevel
      ? summary.ready && summary.months.length === 0
      : items.length === 0 && !timeline.busy);
  // The sticky header names the day at the top. Under a row that shares several days there is none: each day carries its own header.
  // The phone's line is opaque, so nothing reads through it and no header has to hide.
  const stickyRow = zoom === "days" ? stickyDayOf(rows, starts, listY, phone ? 0 : STICKY_DAY_PX) : undefined;
  const inView = listY <= 0 || !currentMonth || rows.length === 0 ? null : stickyRow ? { label: stickyRow.label, place: places.ofDay(stickyRow.day) } : { label: zoom === "years" ? currentMonth.slice(0, 4) : monthLabel(currentMonth), place: zoom === "all" ? places.ofMonth(currentMonth) : "" };

  return (
    <div className={`relative h-full max-md:bg-[var(--paper)] ${phoneBar ? "[--photos-top:calc(var(--stage-top)+44px)]" : "[--photos-top:var(--stage-top)]"}`} data-testid="photos-view">
      <section
        ref={scrollRef}
        {...stageScroll}
        aria-label="Photos"
        onKeyDown={onKeyDown}
        {...boxHandlers}
        className={`absolute inset-0 overflow-y-auto overflow-x-hidden [overflow-anchor:none] pb-28 pt-[var(--photos-top)] [scroll-padding-top:calc(var(--photos-top)+12px)]`}
      >
        <div
          ref={headRef}
          // The phone's search pill floats at the top of the stage; the controls below it make room so nothing sits under it.
          className={`flex flex-col gap-[18px] px-6 pb-4 pt-[18px] max-md:px-4 ${cardLevel ? "max-md:pb-4" : "max-md:pb-1"} max-md:pt-1 md:pr-[88px] ${search.open ? "md:pt-[72px] max-md:pt-[72px]" : ""}`}
        >
          <h1 id="stage-title" className="sr-only">
            Photos
          </h1>
          <PeopleNotice workspace={workspace} />
          <ThumbnailsNotice left={items.length > 0 ? thumbnailsLeft : 0} />
          {query !== "" ? <AlbumMatches workspace={workspace} query={query} /> : null}
          {memoriesPending && query === "" && filter === "all" ? (
            // The row's own height, so the timeline does not jump down when the cards arrive.
            <div aria-hidden="true" data-testid="memories-reserve" className="h-[178px] max-md:h-[142px]" />
          ) : query !== "" || filter !== "all" ? null : (
            <MemoriesRow
              memories={memories}
              onOpen={(memory) => router.history.push(memoryHref(memory.id))}
              onSeeAll={() => router.history.push(MEMORIES_HREF)}
            />
          )}
        </div>
        <div className={`px-6 md:pr-[88px] ${noFolder || empty || (timeline.failed && items.length === 0) ? "max-md:px-4" : "max-md:px-0"}`}>
          {noFolder ? (
            <PhotosNoFolder onUpload={uploadToPhotos} onChoose={() => void router.navigate({ to: "/settings/$section", params: { section: "photos" } })} />
          ) : empty ? (
            <PhotosEmpty filter={filter} query={query} />
          ) : timeline.failed && items.length === 0 ? (
            <PhotosFailed onRetry={timeline.retry} />
          ) : (
            <>
              <div
                ref={attachList}
                role="grid"
                aria-label={cardLevel ? "Photo groups" : "Photos"}
                aria-busy={firstLoad}
                style={{ height: firstLoad ? undefined : listHeight }}
                className={`relative touch-pan-y max-md:[--tile-radius:0px] transition-opacity duration-100 motion-reduce:transition-none ${search.pending ? "opacity-50" : ""}`}
              >
                {firstLoad ? (
                  <PhotosSkeleton width={width} />
                ) : (
                  visible.map((v) => {
                    const row = rows[v.index];
                    if (!row) return null;
                    // A day header that reaches the sticky one hides: the sticky bar says the same, and two labels would overlap (text on text) under its glass.
                    const top = v.start - scrollMargin;
                    const underSticky = !phone && stickyRow !== undefined && headerUnderSticky(row, top, listY, STICKY_DAY_PX);
                    return (
                      <div
                        key={v.key}
                        style={{
                          transform: `translateY(${top}px)`,
                          height: row.height,
                        }}
                        className={`absolute left-0 top-0 w-full ${underSticky ? "invisible" : ""}`}
                      >
                        <PhotosRow row={row} handlers={handlers} />
                      </div>
                    );
                  })
                )}
              </div>
              {box ? <div aria-hidden="true" data-testid="photos-box" className="pointer-events-none absolute z-10 border border-[var(--coral-line)] bg-[var(--coral-soft)]" style={box} /> : null}
              {timeline.failed && items.length > 0 ? (
                <PhotosRetryNote onRetry={timeline.retry} />
              ) : null}
            </>
          )}
        </div>
      </section>
      {phoneBar ? (
        <PhotosPhoneBar
          now={inView}
          count={countText(0)}
          months={summary.months}
          onJumpMonth={jumpToMonth}
          zoom={zoom}
          onZoom={chooseZoom}
          size={size}
          onSize={chooseSize}
          filter={filter}
          onFilter={changeFilter}
        />
      ) : null}
      {stickyRow && !phone ? (
        <StickyDay
          row={stickyRow}
          selected={selected}
          selecting={selecting}
          onToggleDay={onToggleDay}
          place={places.ofDay(stickyRow.day)}
        />
      ) : null}
      <DateScrubber
        model={scrubber}
        current={currentMonth}
        onJump={jumpToMonth}
      />
      <PhoneScrubber
        model={scrubber}
        current={currentMonth}
        onJump={jumpToMonth}
        scrollRef={scrollRef}
      />
      {timeline.jumped && !cardLevel ? (
        <button
          type="button"
          onClick={backToLatest}
          className={`absolute left-1/2 z-20 h-8 -translate-x-1/2 rounded-full border ${search.open ? "top-[calc(var(--stage-top)+64px)]" : "top-[calc(var(--photos-top)+12px)]"} border-[var(--line-2)] bg-[var(--paper)] px-4 text-[13px] font-medium text-[var(--ink)] shadow-[var(--shadow-pill)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]`}
        >
          Back to latest
        </button>
      ) : null}
      <PhotosSearch search={search} query={photoQuery} picturesOn={picturesOn} found={summary.ready ? summary.total : null} busy={timeline.busy} byPicture={byPicture} />
      {toolMenu}
      <SelectionPill
        photos
        items={selectedItems}
        commands={photoCommands}
        onAddToAlbum={(list) => {
          useAlbumPickerStore.getState().request(list, () => useSelectionStore.getState().clearSelection());
        }}
        onSetLocation={(list) => {
          useLocationStore.getState().ask(list.map((item) => item.id), () => { useSelectionStore.getState().clearSelection(); summary.refresh(); });
        }}
        onClear={() => useSelectionStore.getState().clearSelection()}
      />
    </div>
  );
}
