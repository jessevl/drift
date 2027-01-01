/**
 * @file useAlbumItems.ts
 * @description Loads an album's photos page by page (manual or smart; a first page the server refused is asked again once the sync queue has sent what was written, since a new album may not be there yet), keeps the album's own facts (kind, sort, cover, rules), and reloads when asked: after an edit, a sort change or a reorder. Reordering moves a photo locally first; deleting drops photos locally first and its Undo puts them back in their places.
 * Used by: AlbumView, AlbumEmbed.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchAlbumItems, type AlbumInfo, type AlbumSort } from "@/api/albumsApi";
import type { Item } from "@/items/types";
import { ALBUM_FIRST_PAGE, takeWarmed } from "@/items/albums/albumWarm";
import { syncSettled } from "@/lib/syncSettled";
import { askForPhotos, useWithoutTrashed } from "@/stores/trashedHereStore";

export interface AlbumItems {
  items: Item[];
  album: AlbumInfo | null;
  loading: boolean;
  failed: boolean;
  hasMore: boolean;
  loadMore: () => void;
  /** Starts over from the first page (the old photos stay until the new ones arrive). */
  reload: () => void;
  /** Moves a photo in front of another in the loaded list (the server call is the caller's). */
  moveLocally: (id: string, before: string) => void;
  /** Drops photos from the loaded list (they were deleted); returns what puts them back where they were (Undo). */
  removeLocally: (ids: readonly string[]) => () => void;
}

export function useAlbumItems(
  id: string,
  sort?: AlbumSort,
  limit = 120,
): AlbumItems {
  const [items, setItems] = useState<Item[]>([]);
  const [album, setAlbum] = useState<AlbumInfo | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [failed, setFailed] = useState(false);
  const [generation, setGeneration] = useState(0);
  const busy = useRef(false);
  const current = useRef(0);

  useEffect(() => {
    const mine = ++current.current;
    busy.current = true;
    const key = `${id}|${sort ?? ""}|${generation}`;
    const first = generation === 0 && sort === undefined && limit === ALBUM_FIRST_PAGE ? takeWarmed(id) : null;
    // An album made here a moment ago may still be in the sync queue (the page opens in the frame after the tap):
    // the server does not know it yet, so the first page is asked again once the queue has sent it.
    (first ?? askForPhotos(() => fetchAlbumItems(id, { sort, limit })))
      .catch(() => syncSettled().then(() => askForPhotos(() => fetchAlbumItems(id, { sort, limit }))))
      .then(
        (page) => {
          if (current.current !== mine) return;
          busy.current = false;
          setItems(page.items);
          setAlbum(page.album);
          setCursor(page.nextCursor);
          setFailed(false);
          setLoadedKey(key);
        },
        () => {
          if (current.current !== mine) return;
          busy.current = false;
          setFailed(true);
          setLoadedKey(key);
        },
      );
  }, [id, sort, limit, generation]);

  const loadMore = useCallback(() => {
    if (!cursor || busy.current) return;
    busy.current = true;
    const mine = current.current;
    askForPhotos(() => fetchAlbumItems(id, { sort, limit, cursor })).then(
      (page) => {
        if (current.current !== mine) return;
        busy.current = false;
        setItems((prev) => [
          ...prev,
          ...page.items.filter((it) => !prev.some((known) => known.id === it.id)),
        ]);
        setCursor(page.nextCursor);
      },
      () => {
        busy.current = false;
        setCursor(null);
      },
    );
  }, [id, sort, limit, cursor]);

  const reload = useCallback(() => setGeneration((g) => g + 1), []);
  const moveLocally = useCallback((moving: string, before: string) => {
    setItems((prev) => {
      const from = prev.find((it) => it.id === moving);
      if (!from) return prev;
      const rest = prev.filter((it) => it.id !== moving);
      const at = before === "" ? rest.length : rest.findIndex((it) => it.id === before);
      if (at < 0) return prev;
      return [...rest.slice(0, at), from, ...rest.slice(at)];
    });
  }, []);

  const removeLocally = useCallback((ids: readonly string[]) => {
    const gone = new Set(ids);
    let before: Item[] = [];
    setItems((prev) => {
      before = prev;
      return prev.filter((it) => !gone.has(it.id));
    });
    // The old order, keeping only what is still there plus what comes back; photos loaded since go after.
    return () =>
      setItems((prev) => {
        const shown = new Set(prev.map((it) => it.id));
        const known = new Set(before.map((it) => it.id));
        return [...before.filter((it) => gone.has(it.id) || shown.has(it.id)), ...prev.filter((it) => !known.has(it.id))];
      });
  }, []);

  const here = useWithoutTrashed(items);
  return {
    items: here,
    album,
    loading: loadedKey !== `${id}|${sort ?? ""}|${generation}`,
    failed,
    hasMore: cursor !== null,
    loadMore,
    reload,
    moveLocally,
    removeLocally,
  };
}
