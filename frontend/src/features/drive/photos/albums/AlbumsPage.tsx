/**
 * @file AlbumsPage.tsx
 * @description The Albums page of Photos (`/drive/photos/albums`), where the pane's Albums row lands: a grid of album cards (cover with its ThumbHash colour, name, count, a lens badge for smart albums) and of album groups, which are folders drawn as stacked covers. Albums and groups can be dragged onto a group card to move them in, and photos dropped on the dashed "Drop photos to make an album" tile open the New album dialog with those photos. `?group=<id>` opens a group, with a trail back up. One "New album" button in the docked bar, with a chevron for Smart album and Album group, opens the New album dialog in the group you are in. Counts and covers come from one request for all albums.
 *
 * Used by: the route drive.photos_.albums.tsx.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpDown, Images, Search } from "@/items/icons/lucide";
import { useSearch } from "@tanstack/react-router";
import { fetchAlbumCounts, type AlbumCount } from "@/api/albumsApi";
import { AppLink } from "@frameer/shell/AppLink";
import { useAlbumDropTarget } from "@/items/dnd/useAlbumDropTarget";
import { useAlbumGroupDrop, useNewAlbumTileDrop } from "@/items/dnd/useAlbumGroupDrop";
import { dragSourceProps } from "@/items/dnd/useItemDnd";
import type { Item } from "@/items/types";
import { Thumb } from "@/items/children/Thumb";
import { hasThumb } from "@/items/children/thumbSizes";
import { itemHref } from "@/items/hrefs";
import { ALBUMS_HREF } from "@/lib/photosZoom";
import { stageScroll } from "@frameer/shell/stageScroll";
import { STAGE_SCROLL_PT18 } from "@/lib/stageScroll";
import { useStageTools, type StageTool } from "@frameer/shell/stageTools";
import { useItemsStore } from "@/stores/itemsStore";
import { useStageText } from "@/stores/stageStatsStore";
import { warmAlbum, warmAlbumView } from "@/items/albums/albumWarm";
import { ORDER_KEY, ORDER_LABELS, orderAlbums, readOrder, type AlbumOrder } from "./albumLists";
import { albumLevel, groupHref } from "./albumGroups";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { FloatingPanel } from "@/items/ui/FloatingPanel";
import { MenuList } from "@/items/ui/MenuList";
import type { PanelAnchor } from "@/items/ui/anchor";
import { EmptyState } from "@frameer/components/ui/EmptyState";
import { useNewAlbumStore } from "@/stores/newAlbumStore";
import { albumName, cardText, isSmartAlbum } from "@/items/albums/albumFacts";
import { useItemMenuHandlers } from "@/items/ui/useItemMenuHandlers";
import { useItemMenuStore } from "@/stores/itemMenuStore";
import { RenameField, RowMenuButton } from "@/items/children/parts";
import { isRenamingOn, useRenameStore } from "@/stores/renameStore";

/** One album card. It takes dropped photos: they are added to the album, and the card lights up while a drag hovers. */
function AlbumCard({ album, info, onChanged }: { album: Item; info: AlbumCount | undefined; onChanged: () => void }) {
  const drop = useAlbumDropTarget(album, onChanged);
  const cover = info?.cover ?? null;
  const dropping = drop.hovered && !drop.refused;
  // The card has the item menu: right click, the … button and a long press on the phone.
  const menu = useItemMenuHandlers(() => [album]);
  const renaming = useRenameStore(isRenamingOn(album.id, "stage"));
  const cardProps = {
    "data-testid": "album-card",
    "aria-label": `${albumName(album)}${info ? `, ${cardText(info.count, info.capped, info.bytes)}` : ""}${isSmartAlbum(album) ? ", smart album" : ""}`,
    className: "flex flex-col gap-2 rounded-[var(--radius-list)] text-[var(--ink)] no-underline outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]",
  };
  const body = (
    <>
        <span
          className={`relative block aspect-[4/3] max-md:aspect-square overflow-hidden rounded-[var(--radius-list)] bg-[var(--paper-3)] ${
            dropping ? "shadow-[0_0_0_2px_var(--coral),0_0_0_7px_var(--coral-soft)]" : ""
          }`}
        >
          {cover && hasThumb(cover) ? (
            <Thumb item={cover} size="m" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-[var(--ink-3)]">
              <Images className="h-8 w-8" strokeWidth={1.4} aria-hidden="true" />
            </span>
          )}
          {isSmartAlbum(album) ? (
            <span
              aria-hidden="true"
              title="Smart album"
              className="absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white"
            >
              <Search className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-col px-0.5">
          {renaming ? <RenameField item={album} /> : <span className="truncate text-sm font-semibold">{albumName(album)}</span>}
          {/* A space between the lines keeps the link's visible text, "Trip 1 photo", inside its label. */}
          {" "}
          <span className="text-[12.5px] text-[var(--ink-2)]">{info ? cardText(info.count, info.capped, info.bytes) : "…"}</span>
        </span>
    </>
  );
  return (
    <li {...drop.handlers} {...menu} {...dragSourceProps(album, (item) => [item])} onPointerEnter={() => warmAlbum(album.id)} onPointerDown={() => warmAlbum(album.id)} data-drop-hover={dropping ? "true" : undefined} className="group relative">
      {renaming ? <div {...cardProps}>{body}</div> : <AppLink href={itemHref(album.id)} {...cardProps}>{body}</AppLink>}
      {renaming ? null : (
        <span className="absolute right-1.5 top-1.5 [@media(hover:none)]:hidden">
          <RowMenuButton
            item={album}
            onOpen={(anchor) => useItemMenuStore.getState().open("menu", [album], anchor)}
            className="bg-black/55 !text-white opacity-0 backdrop-blur-sm hover:!bg-black/70 group-hover:opacity-100 group-focus-within:opacity-100"
          />
        </span>
      )}
    </li>
  );
}

/** A card's place while the albums are on their way: the same box, so the page holds its shape when they arrive (the cover keeps its 4:3, the lines their height). */
function AlbumCardSkeleton() {
  return (
    <li aria-hidden="true" data-testid="album-card-skeleton" className="flex flex-col gap-2">
      <span className="block aspect-[4/3] max-md:aspect-square rounded-[var(--radius-list)] bg-[var(--paper-3)]" />
      <span className="flex min-w-0 flex-col px-0.5">
        <span className="text-sm font-semibold">&nbsp;</span> <span className="text-[12.5px]">&nbsp;</span>
      </span>
    </li>
  );
}

/** An album group: a folder drawn as the covers of its albums, stacked. It opens the group. */
function GroupCard({ group, albums, counts }: { group: Item; albums: readonly Item[]; counts: Record<string, AlbumCount> }) {
  const covers = albums.map((album) => counts[album.id]?.cover ?? null).filter((cover) => cover !== null && hasThumb(cover)).slice(0, 3);
  const drop = useAlbumGroupDrop(group);
  const dropping = drop.hovered && !drop.refused;
  return (
    <li {...drop.handlers} {...dragSourceProps(group, (item) => [item])} data-drop-hover={dropping ? "true" : undefined} data-dropping={dropping ? "true" : undefined}>
      <AppLink
        href={groupHref(group.id)}
        data-testid="album-group-card"
        aria-label={`${group.name}, ${albums.length === 1 ? "1 album" : `${albums.length} albums`}, album group`}
        className="flex flex-col gap-2 rounded-[var(--radius-list)] text-[var(--ink)] no-underline outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        <span className={`relative block aspect-[4/3] max-md:aspect-square rounded-[var(--radius-list)] ${dropping ? "shadow-[0_0_0_2px_var(--coral),0_0_0_7px_var(--coral-soft)]" : ""}`}>
          {[2, 1, 0].map((layer) => {
            const cover = covers[layer];
            return (
              <span
                key={layer}
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 top-0 overflow-hidden rounded-[var(--radius-list)] border border-[var(--line-2)] bg-[var(--paper-3)]"
                style={{ transform: `translateY(${-layer * 7}px) scale(${1 - layer * 0.06})`, zIndex: 3 - layer }}
              >
                {cover ? <Thumb item={cover} size="m" /> : null}
              </span>
            );
          })}
        </span>
        <span className="flex min-w-0 flex-col px-0.5">
          <span className="truncate text-sm font-semibold">{group.name}</span>
          <span className="text-[12.5px] text-[var(--ink-2)]">{albums.length === 1 ? "1 album" : `${albums.length} albums`}</span>
        </span>
      </AppLink>
    </li>
  );
}

/** The dashed tile at the end of the grid: photos dropped on it start a new album (the New album dialog, with the photos in it). */
function NewAlbumTile({ parent }: { parent: string | undefined }) {
  const drop = useNewAlbumTileDrop((photos) => useNewAlbumStore.getState().show("album", { parent, photos: photos.map((photo) => photo.id) }));
  const dropping = drop.hovered && !drop.refused;
  return (
    <li {...drop.handlers} data-testid="album-drop-tile" data-dropping={dropping ? "true" : undefined}>
      <span
        className={`grid aspect-[4/3] max-md:aspect-square place-items-center rounded-[var(--radius-list)] border-[1.5px] border-dashed bg-[var(--paper-2)] px-3 text-center text-[13px] ${
          dropping ? "border-[var(--coral)] bg-[var(--coral-soft)] text-[var(--coral-ink)]" : "border-[var(--line-2)] text-[var(--ink-2)]"
        }`}
      >
        Drop photos to make an album
      </span>
    </li>
  );
}

export function AlbumsPage() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const byId = useItemsStore((s) => s.byId);
  const raw = (useSearch({ strict: false }) as { group?: unknown }).group;
  const group = raw === undefined || raw === "" ? undefined : String(raw);
  const [counts, setCounts] = useState<Record<string, AlbumCount>>({});
  const [loaded, setLoaded] = useState(false);
  const [menu, setMenu] = useState<PanelAnchor | null>(null);
  const [sortMenu, setSortMenu] = useState<PanelAnchor | null>(null);
  const [order, setOrder] = useState<AlbumOrder>(readOrder);
  const chooseOrder = (next: AlbumOrder) => {
    setOrder(next);
    try {
      localStorage.setItem(ORDER_KEY, next);
    } catch {
      // A private window keeps the choice for this visit only.
    }
  };

  const level = useMemo(() => albumLevel(Object.values(byId), group), [byId, group]);
  const { groups, trail } = level;
  const albums = useMemo(() => orderAlbums(level.albums, order), [level.albums, order]);
  const inGroup = trail[trail.length - 1]?.id;
  const allAlbums = useMemo(() => Object.values(byId).filter((item) => item.type === "album" && !item.deleted), [byId]);
  const key = allAlbums.map((a) => a.id).join(",");
  const load = useCallback(() => {
    if (!workspace) return;
    fetchAlbumCounts(workspace).then(
      (next) => {
        setCounts(next);
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  }, [workspace]);
  useEffect(load, [load, key]);

  // One "New album" button with a chevron for the other two kinds; each opens the dialog in the group you are in.
  const tools = useMemo<StageTool[]>(
    () => [
      {
        id: "new-album",
        label: "New album",
        text: "New album",
        motion: "new",
        icon: Images,
        onClick: () => useNewAlbumStore.getState().show("album", { parent: inGroup }),
        split: { label: "More kinds of album", open: menu !== null, onClick: (anchor) => setMenu(anchor) },
      },
      { id: "sort", label: "Sort", icon: ArrowUpDown, active: sortMenu !== null, onClick: (anchor) => setSortMenu(anchor) },
    ],
    [inGroup, menu, sortMenu],
  );
  useStageTools(tools);
  // The page that opens an album is a lazy chunk: it loads while the cards are looked at.
  useEffect(() => {
    const timer = setTimeout(warmAlbumView, 300);
    return () => clearTimeout(timer);
  }, []);

  // The status line counts the albums, not the workspace's items.
  const albumCount = allAlbums.length;
  useStageText(`${albumCount.toLocaleString()} ${albumCount === 1 ? "album" : "albums"}`);

  const empty = albums.length === 0 && groups.length === 0;
  // The counts can arrive before the tree has the albums: until they are there the page shows their places, never "No albums yet" and then cards pushing it away.
  const waiting = allAlbums.length === 0 && (!loaded || Object.keys(counts).length > 0);
  const show = (kind: "album" | "smart" | "group") => useNewAlbumStore.getState().show(kind, { parent: inGroup });
  return (
    <section
      aria-labelledby="stage-title"
      {...stageScroll}
      data-testid="albums-page"
      className={`h-full overflow-y-auto pb-28 ${STAGE_SCROLL_PT18}`}
    >
      <h1 id="stage-title" className="sr-only">
        Albums
      </h1>
      {trail.length > 0 ? (
        <nav aria-label="Album groups" className="mb-3 flex flex-wrap items-center gap-1.5 px-6 text-[13px] text-[var(--ink-2)] max-md:px-3">
          <AppLink href={ALBUMS_HREF} className="text-[var(--ink-2)] no-underline hover:text-[var(--ink)]">
            Albums
          </AppLink>
          {trail.map((crumb, index) => (
            <span key={crumb.id} className="flex items-center gap-1.5">
              <span aria-hidden="true">{"›"}</span>
              {index === trail.length - 1 ? (
                <span aria-current="page" className="font-semibold text-[var(--ink)]">
                  {crumb.name}
                </span>
              ) : (
                <AppLink href={groupHref(crumb.id)} className="text-[var(--ink-2)] no-underline hover:text-[var(--ink)]">
                  {crumb.name}
                </AppLink>
              )}
            </span>
          ))}
        </nav>
      ) : null}
      {empty && !waiting ? (
        <EmptyState kind="albums" testId="albums-empty" title="No albums yet">
          Make one here, or select photos in the timeline and choose Add to album.
        </EmptyState>
      ) : null}
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3.5 px-6 max-md:grid-cols-2 max-md:gap-2.5 max-md:px-3" aria-busy={waiting || undefined}>
        {waiting
          ? Array.from({ length: Math.min(Math.max(Object.keys(counts).length, 4), 12) }, (_, i) => <AlbumCardSkeleton key={i} />)
          : null}
        {groups.map((folder) => (
          <GroupCard key={folder.id} group={folder} albums={Object.values(byId).filter((item) => item.type === "album" && !item.deleted && item.parent === folder.id)} counts={counts} />
        ))}
        {albums.map((album) => (
          <AlbumCard key={album.id} album={album} info={counts[album.id]} onChanged={load} />
        ))}
        <NewAlbumTile parent={inGroup} />
      </ul>
      {sortMenu ? (
        <FloatingPanel anchor={sortMenu} onClose={() => setSortMenu(null)} label="Sort albums" role="menu">
          <MenuList
            onDone={() => setSortMenu(null)}
            entries={(Object.keys(ORDER_LABELS) as AlbumOrder[]).map((key) => ({ id: key, label: ORDER_LABELS[key], checked: order === key, onSelect: () => chooseOrder(key) }))}
          />
        </FloatingPanel>
      ) : null}
      {menu ? (
        <FloatingPanel anchor={menu} onClose={() => setMenu(null)} label="New" role="menu">
          <MenuList
            onDone={() => setMenu(null)}
            entries={[
              { id: "album", label: "Album", onSelect: () => show("album") },
              { id: "smart", label: "Smart album", onSelect: () => show("smart") },
              { id: "group", label: "Album group", onSelect: () => show("group") },
            ]}
          />
        </FloatingPanel>
      ) : null}
    </section>
  );
}
