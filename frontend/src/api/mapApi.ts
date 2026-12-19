/**
 * @file mapApi.ts
 * @description The map's calls: the viewport's clusters or points (`GET /api/media/geo`), the photos of a box for the cell sheet (`list=1`), the Places list (`GET /api/media/geo/places`) and setting a position by hand (`PATCH /api/media/location`). Filters are plain values here (a date range, favourites, videos, an album, a place key) and become the server's query in one place.
 * Based on docs/api/items.md (`GET /api/media/geo`, `PATCH /api/media/location`)
 *
 * Used by: features/drive/photos/map.
 */
import type { Item } from "@/items/types";
import { pb } from "./client";
import { toItem } from "./itemsApi";

/** minLon, minLat, maxLon, maxLat; minLon above maxLon means the box crosses the antimeridian. */
export type BBox = readonly [number, number, number, number];

export interface MapFilters {
  /** Local capture dates, `YYYY-MM-DD`: from inclusive, to exclusive. */
  from?: string;
  to?: string;
  starred?: boolean;
  video?: boolean;
  album?: string;
  /** A key of the Places list (`PT`, `PT|11`, `PT|11|2267057`). */
  place?: string;
}

export interface GeoCluster {
  key: string;
  lat: number;
  lon: number;
  count: number;
  /** "Sintra, Portugal" of the cover. */
  place?: string;
  cover: Item;
  /** The cell: minLon, minLat, maxLon, maxLat. */
  box: BBox;
}

export interface GeoPoint {
  lat: number;
  lon: number;
  item: Item;
}

export interface GeoResult {
  clusters: GeoCluster[];
  points: GeoPoint[];
  total: number;
}

export interface GeoList {
  items: Item[];
  count: number;
  /** Oldest and newest local capture time in the box. */
  from: string;
  to: string;
  place?: string;
}

export interface PlaceNode {
  key: string;
  label: string;
  count: number;
  box: BBox;
  children?: PlaceNode[];
}


function query(workspace: string, filters: MapFilters): Record<string, string> {
  const q: Record<string, string> = { workspace };
  if (filters.from) q.from = filters.from;
  if (filters.to) q.to = filters.to;
  if (filters.starred) q.starred = "1";
  if (filters.video) q.kind = "video";
  if (filters.album) q.album = filters.album;
  if (filters.place) q.place = filters.place;
  return q;
}

interface RawCover {
  cover: Record<string, unknown>;
}

export async function fetchGeo(workspace: string, bbox: BBox, zoom: number, filters: MapFilters, signal?: AbortSignal): Promise<GeoResult> {
  const response = await pb.send<{ clusters: (Omit<GeoCluster, "cover"> & RawCover)[]; points: { lat: number; lon: number; item: Record<string, unknown> }[]; total: number }>(
    "/api/media/geo",
    { query: { ...query(workspace, filters), bbox: bbox.join(","), zoom: String(Math.round(zoom * 100) / 100) }, requestKey: null, signal },
  );
  return {
    total: response.total,
    clusters: response.clusters.map((c) => ({ ...c, cover: toItem(c.cover) })),
    points: response.points.map((p) => ({ lat: p.lat, lon: p.lon, item: toItem(p.item) })),
  };
}

export async function fetchGeoList(workspace: string, bbox: BBox | null, filters: MapFilters, limit = 300): Promise<GeoList> {
  const q = { ...query(workspace, filters), list: "1", limit: String(limit) };
  if (bbox) Object.assign(q, { bbox: bbox.join(",") });
  const response = await pb.send<Omit<GeoList, "items"> & { items: Record<string, unknown>[] }>("/api/media/geo", { query: q, requestKey: null });
  return { ...response, items: response.items.map(toItem) };
}

export interface GeoPlaces {
  places: PlaceNode[];
  /** Photos without a position. */
  unplaced: number;
}

export async function fetchGeoPlaces(workspace: string, filters: MapFilters): Promise<GeoPlaces> {
  const response = await pb.send<GeoPlaces>("/api/media/geo/places", { query: query(workspace, filters), requestKey: null });
  return { places: response.places ?? [], unplaced: response.unplaced ?? 0 };
}

/** Puts photos at a position. The file is untouched; the server marks the position as chosen by hand and names the place. */
export const setMediaLocation = (workspace: string, ids: readonly string[], lat: number, lon: number): Promise<{ updated: number; place: string }> =>
  pb.send("/api/media/location", { method: "PATCH", body: { workspace, ids, lat, lon }, requestKey: null });
