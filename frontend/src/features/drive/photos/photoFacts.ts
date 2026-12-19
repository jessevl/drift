/**
 * @file photoFacts.ts
 * @description What the Photos view reads off a photo: its aspect ratio (clamped, and frozen the first time it is read so a thumbnail arriving later cannot move the layout), video duration, and the UTC day and month it is grouped under with their labels.
 * Used by: justify, rowsModel, the tiles.
 */
import type { MediaFilter } from "@/api/mediaApi";
import type { Item } from "@/items/types";
import { formatBytes } from "@/lib/format";

/** Aspect ratios outside this range are clamped, so an extreme panorama does not take a row alone. */
export const MIN_ASPECT = 0.5;
export const MAX_ASPECT = 2.5;
/** The ratio assumed until the server knows the size. */
export const UNKNOWN_ASPECT = 1.5;

/** Ratios kept for the session; the oldest are dropped past this many (a library of hundreds of thousands of photos would otherwise keep one per photo seen). */
const FROZEN_MAX = 20_000;
const frozen = new Map<string, number>();

function sizeOf(item: Item): { width: number; height: number } | null {
  const meta = item.meta;
  if (typeof meta !== "object" || meta === null) return null;
  const { width, height } = meta as { width?: unknown; height?: unknown };
  return typeof width === "number" &&
    typeof height === "number" &&
    width > 0 &&
    height > 0
    ? { width, height }
    : null;
}

/**
 * width / height of the upright photo, clamped. The first answer for an id is kept for the session: a photo whose size
 * arrives after its thumbnail (dimensions are written by the thumbnail job) keeps the ratio it was laid out with.
 */
export function aspectOf(item: Item): number {
  const known = frozen.get(item.id);
  if (known !== undefined) return known;
  const size = sizeOf(item);
  const aspect = size
    ? Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, size.width / size.height))
    : UNKNOWN_ASPECT;
  frozen.set(item.id, aspect);
  if (frozen.size > FROZEN_MAX) frozen.delete(frozen.keys().next().value ?? "");
  return aspect;
}

/** Seconds of a video from `meta.duration`, or null. */
export function durationOf(item: Item): number | null {
  const meta = item.meta;
  if (typeof meta !== "object" || meta === null) return null;
  const { duration } = meta as { duration?: unknown };
  return typeof duration === "number" && duration > 0 ? duration : null;
}

/** `0:42`, `12:05`, `1:02:03`. */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

export function isVideo(item: Item): boolean {
  return item.mime.startsWith("video/");
}

/** The local capture time of a photo (the photographer's wall clock, in database format): what days and months group by. */
export function localTaken(item: Pick<Item, "takenAt" | "takenLocal">): string {
  return item.takenLocal || item.takenAt;
}

/** `2026-10-12` from a local capture time; items without a capture date fall under `undated`. */
export function dayOf(takenAt: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(takenAt) ? takenAt.slice(0, 10) : "undated";
}

/** `2026-10`. */
export function monthOf(takenAt: string): string {
  return /^\d{4}-\d{2}/.test(takenAt) ? takenAt.slice(0, 7) : "undated";
}

function utc(year: string, month: string, day = "01"): Date {
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
}

/** A day header: `Sat 12 Oct`, with the year when it is not the current one (`Sat 12 Oct 2024`). One format for every
 * header of the timeline, full rows and shared strips alike, so two headers on one screen never read differently
 *. The day is the UTC day of the capture time, as grouped. */
export function dayLabel(
  day: string,
  locale?: string,
  now: Date = new Date(),
): string {
  if (day === "undated") return "Undated";
  const [y = "1970", m = "01", d = "01"] = day.split("-");
  const date = utc(y, m, d);
  return date.toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(date.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: "numeric" as const }),
    timeZone: "UTC",
  });
}

/** The header over a day that shares its row with others: the same words as `dayLabel`. */
export function shortDayLabel(
  day: string,
  locale?: string,
  now: Date = new Date(),
): string {
  return dayLabel(day, locale, now);
}

/** `October 2026`. */
export function monthLabel(month: string, locale?: string): string {
  if (month === "undated") return "Undated";
  const [y = "1970", m = "01"] = month.split("-");
  return utc(y, m).toLocaleDateString(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** `9 photos · 1 video`; `plus` marks a count of what is loaded so far. */
export function countLabel(
  photos: number,
  videos: number,
  plus = false,
): string {
  const parts: string[] = [];
  const mark = plus ? "+" : "";
  if (photos > 0)
    parts.push(
      `${photos.toLocaleString()}${mark} ${photos === 1 && !plus ? "photo" : "photos"}`,
    );
  if (videos > 0)
    parts.push(
      `${videos.toLocaleString()}${mark} ${videos === 1 && !plus ? "video" : "videos"}`,
    );
  return parts.join(" · ");
}

/** The count line of the bar: photos and videos for All, one noun for the other filters. */
export function summaryLine(
  filter: MediaFilter,
  total: number,
  videos: number | null,
  bytes = 0,
): string {
  const line = countLine(filter, total, videos);
  return line && bytes > 0 ? `${line} · ${formatBytes(bytes)}` : line;
}

function countLine(
  filter: MediaFilter,
  total: number,
  videos: number | null,
): string {
  if (filter === "all")
    return videos === null
      ? ""
      : countLabel(total - videos, videos).replace(/^$/, "0 photos");
  if (filter === "places")
    return total === 1
      ? "1 photo with a place"
      : `${total.toLocaleString()} photos with a place`;
  if (filter === "nolocation")
    return total === 1
      ? "1 photo with no location"
      : `${total.toLocaleString()} photos with no location`;
  const noun = {
    favorites: "favorites",
    videos: "videos",
    screenshots: "screenshots",
  }[filter];
  return total === 1 && filter !== "favorites"
    ? `1 ${noun.replace(/s$/, "")}`
    : `${total.toLocaleString()} ${noun}`;
}
