/**
 * @file albumLists.ts
 * @description How lists of albums are put in order and found: the Albums page's sort (recently changed, name, date created) and the albums whose names match what Photos' search has typed (every word, plural or not).
 * Used by: AlbumsPage, AlbumMatches.
 */
import { albumName } from "@/items/albums/albumFacts";
import type { Item } from "@/items/types";

export type AlbumOrder = "recent" | "name" | "date";
export const ORDER_LABELS: Record<AlbumOrder, string> = {
  recent: "Recently changed",
  name: "Name",
  date: "Date created",
};
export const ORDER_KEY = "drift-albums-order";

export function readOrder(): AlbumOrder {
  try {
    const stored = localStorage.getItem(ORDER_KEY);
    return stored === "name" || stored === "date" ? stored : "recent";
  } catch {
    return "recent";
  }
}

/** The albums in the chosen order: newest change or creation first, or by name. */
export function orderAlbums(
  albums: readonly Item[],
  order: AlbumOrder,
): Item[] {
  const list = [...albums];
  if (order === "name")
    return list.sort((a, b) =>
      albumName(a).localeCompare(albumName(b), undefined, {
        sensitivity: "base",
        numeric: true,
      }),
    );
  const time = (item: Item) => (order === "date" ? item.created : item.updated);
  return list.sort((a, b) =>
    time(a) < time(b) ? 1 : time(a) > time(b) ? -1 : 0,
  );
}

/** The albums (not trashed) whose names hold every word of the query, singular or plural; at most six. */
export function matchAlbums(albums: readonly Item[], query: string): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const stem = (word: string) =>
    word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
  return albums
    .filter((album) => {
      const name = albumName(album).toLowerCase();
      return words.every(
        (word) => name.includes(word) || name.includes(stem(word)),
      );
    })
    .sort((a, b) => albumName(a).localeCompare(albumName(b)))
    .slice(0, 6);
}
