/**
 * @file AlbumPicker.tsx
 * @description The "Add to album" dialog: a search box, "New album…" at the top (named after what was typed), then manual albums with the most recently changed first. A smart album is not offered (it fills itself). Choosing one adds every selected photo in one request and shows "Added 12 photos to Lisbon" with Undo.
 *
 * Used by: PhotosView.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useThumbUrl } from "@/items/children/useThumbUrl";
import { Images, Plus } from "@/items/icons/lucide";
import type { Item } from "@/items/types";
import { useAlbumPickerStore } from "@/stores/albumPickerStore";
import { useItemsStore } from "@/stores/itemsStore";
import { fetchAlbumCounts, type AlbumCount } from "@/api/albumsApi";
import { useNewAlbumStore } from "@/stores/newAlbumStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { addToAlbum, createManualAlbum } from "./albumActions";
import { albumName, countText, isSmartAlbum } from "./albumFacts";

const ROW =
  "flex w-full items-center gap-2.5 rounded-xl border-0 bg-transparent px-3 py-2 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

/** One album: its cover (the album's own thumbnail, else the glyph), its name and how many photos it holds. */
function AlbumRow({ album, info, onChoose }: { album: Item; info: AlbumCount | undefined; onChoose: () => void }) {
  // The album item carries no thumbnail of its own: the counts say which photo covers it.
  const cover = useThumbUrl(info?.cover ?? album, "s");
  // An album's photos are in its document, so the item row has no count; the server's counts say it (the Albums page's source).
  const count = info?.count ?? null;
  return (
    <button type="button" onClick={onChoose} className={ROW}>
      <span className="flex h-9 w-9 flex-none items-center justify-center overflow-hidden rounded-[9px] bg-[var(--paper-3)]">
        {cover ? <img src={cover} alt="" className="h-full w-full object-cover" draggable={false} /> : <Images className="h-4 w-4 text-[var(--ink-2)]" aria-hidden="true" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{albumName(album)}</span>
        <span className="block text-[12px] text-[var(--ink-2)]">{count === null ? "\u00a0" : countText(count, info?.capped === true)}</span>
      </span>
    </button>
  );
}

/** Mounted only while photos are waiting, so every opening starts with an empty search. */
export function AlbumPicker() {
  const photos = useAlbumPickerStore((s) => s.photos);
  return photos.length > 0 ? <PickerDialog photos={photos} /> : null;
}

function PickerDialog({ photos }: { photos: readonly Item[] }) {
  const byId = useItemsStore((s) => s.byId);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [counts, setCounts] = useState<Record<string, AlbumCount>>({});
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    fetchAlbumCounts(workspace).then((next) => live && setCounts(next), () => undefined);
    return () => {
      live = false;
    };
  }, [workspace]);

  useEffect(() => {
    input.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") useAlbumPickerStore.getState().close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const albums = useMemo(() => {
    const text = query.trim().toLowerCase();
    return Object.values(byId)
      .filter((item) => item.type === "album" && !item.deleted && !isSmartAlbum(item))
      .filter((item) => text === "" || albumName(item).toLowerCase().includes(text))
      .sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0))
      .slice(0, 50);
  }, [byId, query]);

  const smartCount = useMemo(() => Object.values(byId).filter((item) => item.type === "album" && !item.deleted && isSmartAlbum(item)).length, [byId]);

  const close = () => useAlbumPickerStore.getState().close();
  const choose = async (album: Item) => {
    const { onAdded } = useAlbumPickerStore.getState();
    const ids = photos.map((photo) => photo.id);
    close();
    await addToAlbum(album, ids, onAdded ?? undefined);
  };
  const makeNew = async () => {
    const typed = query.trim();
    const { onAdded } = useAlbumPickerStore.getState();
    const ids = photos.map((photo) => photo.id);
    close();
    // Nothing typed: the New album dialog asks for the name first, then adds the photos.
    if (!typed) {
      useNewAlbumStore.getState().show("album", { photos: ids });
      return;
    }
    const name = typed;
    const album = await createManualAlbum(name);
    await addToAlbum(album, ids, onAdded ?? undefined);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-[var(--scrim)] px-4 pt-[14vh]" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add to album"
        data-testid="album-picker"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[60vh] w-full max-w-md flex-col gap-1 rounded-[var(--radius-card)] bg-[var(--paper)] p-2 shadow-[var(--shadow-float)]"
      >
        <h2 className="m-0 px-3 pb-1 pt-2 text-[15px] font-semibold text-[var(--ink)]">
          Add {photos.length === 1 ? "1 photo" : `${photos.length.toLocaleString()} photos`} to an album
        </h2>
        <input
          ref={input}
          aria-label="Search albums"
          placeholder="Search albums"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mx-2 mb-1 h-9 rounded-[10px] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        />
        <ul className="m-0 flex min-h-0 list-none flex-col overflow-auto p-0">
          <li>
            <button type="button" onClick={() => void makeNew()} className={`${ROW} font-medium text-[var(--coral-ink)]`}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {query.trim() ? `New album “${query.trim()}”` : "New album…"}
            </button>
          </li>
          {albums.map((album) => (
            <li key={album.id}>
              <AlbumRow album={album} info={counts[album.id]} onChoose={() => void choose(album)} />
            </li>
          ))}
          {smartCount > 0 && query.trim() === "" ? (
            <li className="px-3 py-1.5 text-[12px] text-[var(--ink-2)]">
              {smartCount === 1 ? "1 smart album fills itself and is not listed." : `${smartCount} smart albums fill themselves and are not listed.`}
            </li>
          ) : null}
          {albums.length === 0 && query.trim() === "" ? (
            <li className="px-3 py-2 text-[13px] text-[var(--ink-2)]">No albums yet. Make the first one above.</li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
