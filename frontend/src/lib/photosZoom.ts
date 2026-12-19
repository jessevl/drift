/**
 * @file photosZoom.ts
 * @description The Photos view's zoom levels and filters as plain values: the order of the levels, stepping one level in or out, the stored choice (guarded `localStorage`), and reading both from the URL's query string.
 * Used by: PhotosView, the bar, the gesture and keyboard handlers, rowsModel.
 */
import type { MediaFilter } from "@/api/mediaApi";

/** From the widest overview to the densest scan. */
export const ZOOM_LEVELS = ["years", "months", "days", "all"] as const;
export type Zoom = (typeof ZOOM_LEVELS)[number];

export const DEFAULT_ZOOM: Zoom = "days";

export const ZOOM_LABELS: Record<Zoom, string> = {
  years: "Years",
  months: "Months",
  days: "Days",
  all: "All",
};

export const FILTERS = [
  "all",
  "favorites",
  "videos",
  "screenshots",
  "places",
  "nolocation",
] as const satisfies readonly MediaFilter[];

export const FILTER_LABELS: Record<MediaFilter, string> = {
  all: "All",
  favorites: "Favorites",
  videos: "Videos",
  screenshots: "Screenshots",
  places: "Places",
  nolocation: "No location",
};

export function isZoom(value: unknown): value is Zoom {
  return (
    typeof value === "string" &&
    (ZOOM_LEVELS as readonly string[]).includes(value)
  );
}

export function isFilter(value: unknown): value is MediaFilter {
  return (
    typeof value === "string" && (FILTERS as readonly string[]).includes(value)
  );
}

/** One level toward `all` (`in`: more, smaller photos) or toward `years` (`out`: fewer, bigger groups). Stops at the ends. */
export function stepZoom(zoom: Zoom, direction: "in" | "out"): Zoom {
  const index = ZOOM_LEVELS.indexOf(zoom) + (direction === "in" ? 1 : -1);
  return (
    ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, Math.max(0, index))] ?? zoom
  );
}

/** The next level in a cycle (the Z key). */
export function cycleZoom(zoom: Zoom): Zoom {
  return (
    ZOOM_LEVELS[(ZOOM_LEVELS.indexOf(zoom) + 1) % ZOOM_LEVELS.length] ??
    DEFAULT_ZOOM
  );
}

/** The Photos route's query string: only values that are known survive. */
export interface PhotosSearch {
  filter?: MediaFilter;
  zoom?: Zoom;
  /** Photos' search words; the timeline shows only the photos that match. */
  q?: string;
  /** `pic=0`: the search finds photos by their words only, not by picture. */
  pic?: false;
  /** `person=<id>`: only the photos of one person (People). */
  person?: string;
}

export function parsePhotosSearch(raw: Record<string, unknown>): PhotosSearch {
  const search: PhotosSearch = {};
  if (isFilter(raw.filter) && raw.filter !== "all") search.filter = raw.filter;
  if (isZoom(raw.zoom)) search.zoom = raw.zoom;
  if (typeof raw.q === "string" && raw.q.trim() !== "") search.q = raw.q.trim().slice(0, 100);
  // The router hands the parsed value back in (`false`) as well as the link's text ("0") or number (0).
  if (raw.pic === "0" || raw.pic === 0 || raw.pic === false) search.pic = false;
  if (typeof raw.person === "string" && /^[a-z0-9]{1,32}$/.test(raw.person)) search.person = raw.person;
  return search;
}

/** The Photos route for a filter (and a zoom level, when the link should pin one), with the search's words, a person and By picture when off (`pic=0`). */
export function photosHref(filter: MediaFilter, zoom?: Zoom, q?: string, extra: { byPicture?: boolean; person?: string | null } = {}): string {
  const query = [
    filter === "all" ? "" : `filter=${filter}`,
    zoom ? `zoom=${zoom}` : "",
    q ? `q=${encodeURIComponent(q)}` : "",
    extra.person ? `person=${encodeURIComponent(extra.person)}` : "",
    extra.byPicture === false && q ? "pic=0" : "",
  ]
    .filter(Boolean)
    .join("&");
  return query ? `/drive/photos?${query}` : "/drive/photos";
}

/** The Albums page and the "See all" page of memories; the breadcrumb and the tools lead there. */
export const ALBUMS_HREF = "/drive/photos/albums";
export const MEMORIES_HREF = "/drive/photos/memories";
/** People: the people and suggested groups, one person's photos, and the review queue. */
export const PEOPLE_HREF = "/drive/photos/people";
export const PEOPLE_REVIEW_HREF = "/drive/photos/people/review";
export const personHref = (id: string): string => `${PEOPLE_HREF}/${encodeURIComponent(id)}`;
export const DUPLICATES_HREF = "/drive/photos/duplicates";
/** The map: the Places row of the pane opens it. Its query (`year`, `filter`, `from`, `to`, `album`) is read by features/drive/photos/map/mapSearch. */
export const MAP_HREF = "/drive/photos/map";

export const ZOOM_STORAGE_KEY = "drift-photos-zoom-level";

export function readStoredZoom(): Zoom {
  try {
    const stored = localStorage.getItem(ZOOM_STORAGE_KEY);
    if (isZoom(stored)) return stored;
  } catch {
    // Storage can be blocked; the default applies.
  }
  return DEFAULT_ZOOM;
}

export function storeZoom(zoom: Zoom): void {
  try {
    localStorage.setItem(ZOOM_STORAGE_KEY, zoom);
  } catch {
    // The choice only lasts for this visit.
  }
}
