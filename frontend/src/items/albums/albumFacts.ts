/**
 * @file albumFacts.ts
 * @description Small facts about albums the lists need without loading a document: whether an album is smart (its excerpt, which the server writes, starts with "Smart album"), its display name, and the count line.
 * Used by: AlbumPicker, AlbumsPage, the album slots.
 */
import { splitExtension } from "@/items/registry";
import { formatBytes } from "@/lib/format";
import type { Item } from "@/items/types";

/** A smart album fills itself from rules; the server writes "Smart album · <rule sentence>" as its excerpt. */
export function isSmartAlbum(album: Pick<Item, "excerpt">): boolean {
  return album.excerpt.startsWith("Smart album");
}

/** "Lisbon" from "Lisbon.dalbum". */
export function albumName(album: Pick<Item, "name" | "type">): string {
  return splitExtension(album.name, album.type).base;
}

/** "214 photos", "1 photo", "1,000+ photos". */
export function countText(count: number, capped: boolean): string {
  const noun = count === 1 && !capped ? "photo" : "photos";
  return `${count.toLocaleString()}${capped ? "+" : ""} ${noun}`;
}

/** "248 photos · 1.2 GB" for an album card; a capped album reads "1,000+ photos · 4.1 GB+". The size is left out while unknown (0). */
export function cardText(count: number, capped: boolean, bytes = 0): string {
  const line = countText(count, capped);
  return bytes > 0 ? `${line} · ${formatBytes(bytes)}${capped ? "+" : ""}` : line;
}

/** "236 photos · 12 videos · 1.2 GB" for the album header, matching the timeline's line (`count` includes the videos). */
export function albumStatusText(count: number, videos: number, capped: boolean, bytes = 0): string {
  const plus = capped ? "+" : "";
  const photos = Math.max(0, count - videos);
  const parts: string[] = [];
  if (photos > 0 || videos === 0) parts.push(`${photos.toLocaleString()}${plus} ${photos === 1 && !capped ? "photo" : "photos"}`);
  if (videos > 0) parts.push(`${videos.toLocaleString()}${plus} ${videos === 1 && !capped ? "video" : "videos"}`);
  if (bytes > 0) parts.push(`${formatBytes(bytes)}${plus}`);
  return parts.join(" · ");
}

/** "Download 248 photos · 1.2 GB?" the question of the album download's confirm step; the size is left out while unknown (0). */
export function downloadQuestion(count: number, capped: boolean, bytes = 0): string {
  return `Download ${cardText(count, capped, bytes)}?`;
}

/** The empty manual album document. */
export const EMPTY_MANUAL_DOC = { version: 1, kind: "manual", sort: "taken" } as const;
