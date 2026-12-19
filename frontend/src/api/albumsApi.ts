/**
 * @file albumsApi.ts
 * @description The album calls: a page of an album's photos (manual or smart) with the album's own facts, bulk add, remove and reorder in one request, the cover and the counts of the albums list.
 * Based on docs/api/albums.md
 *
 * Every call is one request over id lists, never one per photo.
 * Used by: the album view, the albums page, the album picker, addToAlbum.
 */
import type { Item } from "@/items/types";
import { pb } from "./client";
import { toItem, toItems } from "./itemsApi";

export type AlbumSort = "taken" | "added" | "manual";

/** What an album page says about the album. */
export interface AlbumInfo {
  id: string;
  kind: "manual" | "smart";
  sort: AlbumSort | "";
  /** A photo id, or "". */
  cover: string;
  /** A smart album's rule document. */
  rules?: unknown;
}

export interface AlbumPage {
  items: Item[];
  nextCursor: string | null;
  album: AlbumInfo;
}

export async function fetchAlbumItems(
  id: string,
  options: { cursor?: string | null; sort?: AlbumSort; limit?: number } = {},
): Promise<AlbumPage> {
  const query: Record<string, string | number> = { limit: options.limit ?? 120 };
  if (options.cursor) query.cursor = options.cursor;
  if (options.sort) query.sort = options.sort;
  const response = await pb.send<{
    items: Record<string, unknown>[];
    nextCursor: string | null;
    album: AlbumInfo;
  }>(`/api/albums/${encodeURIComponent(id)}/items`, { query, requestKey: null });
  return {
    items: toItems(response.items),
    nextCursor: response.nextCursor ?? null,
    album: response.album,
  };
}

export interface AlbumEdit {
  add?: readonly string[];
  remove?: readonly string[];
  /** Puts `id` in front of `before` (an empty `before` moves it to the end). Manual order only. */
  moveBefore?: { id: string; before: string };
}

export interface AlbumEditResult {
  added: number;
  removed: number;
  count: number;
}

export function editAlbum(
  id: string,
  edit: AlbumEdit,
): Promise<AlbumEditResult> {
  return pb.send<AlbumEditResult>(`/api/albums/${encodeURIComponent(id)}/items`, {
    method: "POST",
    body: edit,
    requestKey: null,
  });
}

export async function setAlbumCover(id: string, item: string): Promise<void> {
  await pb.send(`/api/albums/${encodeURIComponent(id)}/cover`, {
    method: "POST",
    body: { item },
    requestKey: null,
  });
}

export interface AlbumCount {
  count: number;
  /** The real number is larger (the count stops at 10,000 for a manual album, 1,000 for a smart one). */
  capped: boolean;
  /** The size of the counted photos in bytes (their current versions); a lower bound when `capped`. */
  bytes: number;
  /** How many of the counted ones are videos; `count` includes them. */
  videos: number;
  /** The cover photo: the chosen one, else the first of a manual album. */
  cover: Item | null;
}

/** The albums (manual and smart) a photo is a member of, by name; trashed albums are left out. */
export async function fetchAlbumsForItem(item: string): Promise<Item[]> {
  const response = await pb.send<{ albums: Record<string, unknown>[] }>("/api/albums/for-item", {
    query: { item },
    requestKey: null,
  });
  return toItems(response.albums ?? []);
}

/** The counts of every album of the workspace, or only of `ids` (at most 200). */
export async function fetchAlbumCounts(
  workspace: string,
  ids?: readonly string[],
): Promise<Record<string, AlbumCount>> {
  const query: Record<string, string> = { workspace };
  if (ids && ids.length > 0) query.ids = ids.join(",");
  const response = await pb.send<{
    counts: Record<
      string,
      { count: number; capped: boolean; bytes?: number; videos?: number; cover?: Record<string, unknown> }
    >;
  }>("/api/albums/counts", { query, requestKey: null });
  return Object.fromEntries(
    Object.entries(response.counts ?? {}).map(([id, c]) => [
      id,
      {
        count: c.count,
        capped: c.capped,
        bytes: c.bytes ?? 0,
        videos: c.videos ?? 0,
        cover: c.cover ? toItem(c.cover) : null,
      },
    ]),
  );
}
