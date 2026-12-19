/**
 * @file liveFacts.ts
 * @description What a tile knows about live photos, motion photos and bursts from the row alone: whether it plays, whether it is the cover of a burst and how many frames the burst has.
 * Used by: PhotoTile, the live photo delete prompt, the Quick Look burst bar.
 */
import type { Item } from "@/items/types";

/** A motion photo (Google, Samsung) carries its video inside the file: `meta.motion = { offset, length }`. */
export function hasEmbeddedMotion(item: Pick<Item, "meta">): boolean {
  const meta = item.meta;
  if (typeof meta !== "object" || meta === null) return false;
  const { motion } = meta as { motion?: unknown };
  return typeof motion === "object" && motion !== null;
}

/** The still of an Apple live photo: a group of two (the video part is hidden on the timeline); a still whose video has not arrived yet is not live. */
export function isAppleLive(item: Pick<Item, "mediaGroup" | "mime" | "groupCount">): boolean {
  return (item.mediaGroup ?? "").startsWith("live:") && item.mime.startsWith("image/") && (item.groupCount ?? 0) >= 2;
}

/** A photo that plays: an Apple live photo or a motion photo. */
export function isLivePhoto(item: Pick<Item, "mediaGroup" | "mime" | "meta" | "groupCount">): boolean {
  return isAppleLive(item) || hasEmbeddedMotion(item);
}

/** The cover of a burst of more than one frame (what the timeline shows as a stack). */
export function burstCount(item: Pick<Item, "mediaGroup" | "groupCount">): number {
  return (item.mediaGroup ?? "").startsWith("burst:") && (item.groupCount ?? 0) > 1 ? (item.groupCount ?? 0) : 0;
}

export function isBurst(item: Pick<Item, "mediaGroup">): boolean {
  return (item.mediaGroup ?? "").startsWith("burst:");
}

/** The label of a tile's accessible name: "IMG_1.HEIC, Live Photo". */
export function tileLabel(item: Item): string {
  const burst = burstCount(item);
  if (burst > 0) return `${item.name}, burst of ${burst} photos`;
  return isLivePhoto(item) ? `${item.name}, Live Photo` : item.name;
}
