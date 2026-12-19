/**
 * @file storyModel.ts
 * @description The story viewer's arithmetic as plain functions: how many progress bars a memory gets, which photos a bar stands for, and the caption of a photo (its place and date).
 * Used by: MemoryStory, useStoryPlayer, tests.
 */
import type { Item } from "@/items/types";

/** Seconds a photo stays up. */
export const STORY_SECONDS = 4;

/** More than this many bars would not fit the width; each bar then stands for several photos. */
export const MAX_BARS = 10;

export function barCount(photos: number): number {
  return Math.max(1, Math.min(MAX_BARS, photos));
}

/** The first and last photo (inclusive) the bar at `bar` stands for. */
export function barRange(
  bar: number,
  bars: number,
  photos: number,
): [number, number] {
  const first = Math.floor((bar * photos) / bars);
  const last = Math.max(first, Math.floor(((bar + 1) * photos) / bars) - 1);
  return [first, last];
}

/** How a bar is drawn: behind the photo in view, the one in view, or ahead. */
export type BarState = "done" | "current" | "ahead";

export function barState(
  bar: number,
  bars: number,
  photos: number,
  index: number,
): BarState {
  const [first, last] = barRange(bar, bars, photos);
  if (index > last) return "done";
  return index >= first ? "current" : "ahead";
}

/**
 * "Lisbon, Portugal" when the photo has an older stored label ("Lisbon, Portugal" or {city, country}). Newer photos store
 * place ids (`{geonameId, cc, level, ...}`); their words are built on the server in the viewer's language
 * (`GET /api/media/place`, `GET /api/media/places`), so this returns "" for them.
 */
export function placeOf(item: Pick<Item, "meta">): string {
  const place = (item.meta as { place?: unknown } | null)?.place;
  if (typeof place === "string") return place;
  if (place && typeof place === "object") {
    const { city, country } = place as { city?: unknown; country?: unknown };
    if (typeof city === "string" && city) return typeof country === "string" && country ? `${city}, ${country}` : city;
  }
  return "";
}

/** "12 May 2026" from a database time (the local capture time, labelled UTC); empty when the photo has none. */
export function dateLabel(takenAt: string): string {
  const time = Date.parse(takenAt.replace(" ", "T"));
  if (Number.isNaN(time)) return "";
  return new Date(time).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The line under the title: place (the label fetched for the photo, else an older stored name) and date, whichever the photo has. */
export function captionOf(item: Item, place?: string): string {
  return [place || placeOf(item), dateLabel(item.takenLocal || item.takenAt)].filter(Boolean).join(" · ");
}
