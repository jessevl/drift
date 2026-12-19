/**
 * @file mapSearch.ts
 * @description The map's state in its URL: the year chip, the Favorites or Videos filter, a date range and an album (what "Show on map" from a trip or an album sets), as plain values with the parser the route validates with and the server filters they become.
 * Used by: the route drive.photos_.map.tsx, MapPage, the "Show on map" links.
 */
import type { MapFilters } from "@/api/mapApi";
import { MAP_HREF } from "@/lib/photosZoom";

export type MapFilter = "favorites" | "videos";

export interface MapSearch {
  filter?: MapFilter;
  /** `2025`, or `earlier` for the years before the ones the chips name. */
  year?: string;
  /** Local dates, `YYYY-MM-DD`: from inclusive, to exclusive (a trip's days). */
  from?: string;
  to?: string;
  album?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR = /^(\d{4}|earlier)$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

export function parseMapSearch(raw: Record<string, unknown>): MapSearch {
  const out: MapSearch = {};
  const filter = text(raw.filter);
  if (filter === "favorites" || filter === "videos") out.filter = filter;
  const year = text(raw.year);
  if (year && YEAR.test(year)) out.year = year;
  const from = text(raw.from);
  if (from && DATE.test(from)) out.from = from;
  const to = text(raw.to);
  if (to && DATE.test(to)) out.to = to;
  const album = text(raw.album);
  if (album && ID.test(album)) out.album = album;
  return out;
}

/** The map's address for a state; empty values are left out. */
export function mapHref(search: MapSearch = {}): string {
  const query = (Object.entries(search) as [string, string | undefined][])
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${encodeURIComponent(value ?? "")}`)
    .join("&");
  return query ? `${MAP_HREF}?${query}` : MAP_HREF;
}

/** The years the chips name, newest first (the three newest with photos), and where "Earlier" begins. */
export function yearChips(years: readonly number[]): { years: number[]; earlierBefore: number | null } {
  const sorted = [...new Set(years)].sort((a, b) => b - a);
  const shown = sorted.slice(0, 3);
  const last = shown[shown.length - 1];
  return { years: shown, earlierBefore: sorted.length > 3 && last !== undefined ? last : null };
}

/** The server's filters for a state. A year chip narrows a trip's own dates only when none was given. */
export function filtersOf(search: MapSearch, earlierBefore: number | null): MapFilters {
  const filters: MapFilters = {};
  if (search.filter === "favorites") filters.starred = true;
  if (search.filter === "videos") filters.video = true;
  if (search.album) filters.album = search.album;
  if (search.from || search.to) {
    if (search.from) filters.from = search.from;
    if (search.to) filters.to = search.to;
  } else if (search.year === "earlier") {
    if (earlierBefore !== null) filters.to = `${earlierBefore}-01-01`;
  } else if (search.year) {
    filters.from = `${search.year}-01-01`;
    filters.to = `${Number(search.year) + 1}-01-01`;
  }
  return filters;
}

const dayOf = (stamp: string): string => stamp.slice(0, 10);

/** The map of a trip: its days. `endAt` is the end of the last day (or the exclusive start of the next), so the range ends the day after it unless it already sits on a midnight. */
export function tripMapHref(startAt: string, endAt: string): string {
  const from = dayOf(startAt);
  const end = new Date(`${dayOf(endAt)}T00:00:00Z`);
  if (Number.isNaN(end.getTime()) || !DATE.test(from)) return mapHref();
  if (!/ 00:00:00(\.0+)?Z?$/.test(endAt)) end.setUTCDate(end.getUTCDate() + 1);
  return mapHref({ from, to: end.toISOString().slice(0, 10) });
}
