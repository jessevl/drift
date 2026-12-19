/**
 * @file mediaApi.ts
 * @description The Photos timeline's calls: pages of `GET /api/media` (older, newer, or from a month or day) and the month summary of `GET /api/media/summary`. A filter is one of the four chips; each maps to the server's parameters here, so no component knows them.
 * Based on docs/api/items.md (`GET /api/media`, `GET /api/media/summary`)
 *
 * The browser revalidates the summary with its ETag on its own (`Cache-Control: private, no-cache`), so a repeat costs one 304.
 * Used by: the Photos view (useTimeline, useMediaSummary), the Photos pane's counts, the map, the palette's Photos scope.
 */
import type { Item } from "@/items/types";
import { pb } from "./client";
import { toItem, toItems } from "./itemsApi";

/** The filter chips of the Photos view. */
export type MediaFilter =
  | "all"
  | "favorites"
  | "videos"
  | "screenshots"
  | "places"
  | "nolocation";

export interface MediaPage {
  items: Item[];
  /** Continues toward older photos; null at the end. */
  nextCursor: string | null;
  /** Continues toward newer photos; null when there are none above. */
  prevCursor: string | null;
}

/**
 * What narrows the photos: a filter chip, a person, Photos' search words and its picture matches. The timeline's pages, its
 * summary and the palette's Photos scope all send it through `mediaSearchParams`, so they always ask the same question
 * (items/photoQuery.ts builds it from what the person chose).
 */
export interface MediaSearch {
  filter: MediaFilter;
  /** Only the photos of one person (People). */
  person?: string;
  /** Photos' search: what was typed; matches name, place, camera and month. */
  q?: string;
  /** Add the photos a recent search by picture of `q` found (`pic=1`, Compass), or keep only those (`only`: the palette's "By picture" group). */
  pic?: boolean | "only";
}

/** The server's parameters for a search: the one place they are written. */
export function mediaSearchParams(search: MediaSearch): Record<string, string> {
  const query: Record<string, string> = { ...filterQuery(search.filter) };
  if (search.person) query.person = search.person;
  if (search.q) query.q = search.q;
  if (search.q && search.pic) query.pic = search.pic === "only" ? "only" : "1";
  return query;
}

export interface MediaRequest extends MediaSearch {
  workspace: string;
  cursor?: string;
  /** `newer` pages come back newest first too. */
  dir?: "older" | "newer";
  /** `YYYY-MM` or `YYYY-MM-DD`: start at the newest photo at or before the end of it. */
  at?: string;
  limit?: number;
}

function filterQuery(filter: MediaFilter): Record<string, string> {
  switch (filter) {
    case "favorites":
      return { starred: "1" };
    case "videos":
      return { kind: "video" };
    case "screenshots":
      return { screenshot: "1" };
    case "places":
      return { places: "1" };
    case "nolocation":
      // Photos only: videos are not placed on the map, and the Places list counts photos.
      return { nolocation: "1", kind: "photo" };
    default:
      return {};
  }
}

interface RawPage {
  items: Record<string, unknown>[];
  nextCursor: string | null;
  prevCursor: string | null;
}

export async function fetchMedia(request: MediaRequest): Promise<MediaPage> {
  const query: Record<string, string | number> = {
    workspace: request.workspace,
    limit: request.limit ?? 120,
    ...mediaSearchParams(request),
  };
  if (request.cursor) query.cursor = request.cursor;
  if (request.dir === "newer") query.dir = "newer";
  if (request.at) query.at = request.at;
  const response = await pb.send<RawPage>("/api/media", {
    query,
    requestKey: null, // older and newer pages load at the same time
  });
  return {
    items: toItems(response.items),
    nextCursor: response.nextCursor ?? null,
    prevCursor: response.prevCursor ?? null,
  };
}

export interface MediaMonth {
  /** `YYYY-MM`, UTC. */
  month: string;
  count: number;
  cover: Item | null;
}

export interface MediaSummary {
  months: MediaMonth[];
  total: number;
  /** Videos among the total, and the size of all of it; both are 0 for the favorites and places filters, which the counters do not know. */
  videos: number;
  bytes: number;
}

export async function fetchMediaSummary(
  workspace: string,
  search: MediaSearch,
  coverMonths: readonly string[] = [],
): Promise<MediaSummary> {
  const query: Record<string, string> = { workspace, ...mediaSearchParams(search) };
  if (coverMonths.length > 0) query.months = coverMonths.join(",");
  const response = await pb.send<{
    months: { month: string; count: number; cover?: Record<string, unknown> }[];
    total: number;
    videos?: number;
    bytes?: number;
  }>("/api/media/summary", { query, requestKey: null });
  return {
    total: response.total,
    videos: response.videos ?? 0,
    bytes: response.bytes ?? 0,
    months: response.months.map((m) => ({
      month: m.month,
      count: m.count,
      cover: m.cover ? toItem(m.cover) : null,
    })),
  };
}
