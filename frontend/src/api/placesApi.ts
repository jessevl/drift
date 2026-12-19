/**
 * @file placesApi.ts
 * @description The place calls of Photos: the place names of geotagged photos grouped by day or month (`GET /api/media/places`), and the place of one photo for the info panel (`GET /api/media/place`). The names come from the bundled offline table; nothing leaves the server. Also the city search of the place picker (`GET /api/places/search`).
 * Based on docs/api/items.md (`GET /api/media/places`) and docs/api/memories.md
 *
 * Used by: usePlaceLabels, GeoEditor, the Info panel's photo section.
 */
import { pb } from "./client";

export interface PlaceCount {
  /** "Lisbon, Portugal". */
  place: string;
  count: number;
}

/** Day (`YYYY-MM-DD`) or month (`YYYY-MM`) keys to their places, most photos first. */
export type PlaceGroups = Record<string, PlaceCount[]>;

export async function fetchMediaPlaces(
  workspace: string,
  by: "day" | "month",
  from: string,
  to: string,
): Promise<PlaceGroups> {
  const response = await pb.send<{ groups: PlaceGroups }>(
    "/api/media/places",
    { query: { workspace, by, from, to }, requestKey: null },
  );
  return response.groups ?? {};
}

/** A city of the bundled offline table. */
export interface City {
  city: string;
  country: string;
  countryCode: string;
  lat: number;
  lon: number;
  population: number;
}

/** Cities whose name starts with the text, most populous first (`GET /api/places/search`). */
export async function searchCities(query: string, limit = 8): Promise<City[]> {
  const response = await pb.send<{ places: City[] }>("/api/places/search", {
    query: { q: query, limit },
    requestKey: null,
  });
  return response.places ?? [];
}

/** The place of one photo, in the viewer's language, for the info panel. */
export interface PhotoPlace {
  /** "Sintra, Portugal". */
  label: string;
  /** "Rua Augusta · Sintra · Lisbon · Portugal" (the street first when a street service answered). */
  info: string;
}

/** The place of one photo (`GET /api/media/place`), or null when it has none (404). */
export async function fetchPhotoPlace(workspace: string, item: string): Promise<PhotoPlace | null> {
  try {
    const response = await pb.send<Partial<PhotoPlace>>("/api/media/place", { query: { workspace, item }, requestKey: null });
    return typeof response.label === "string" && response.label !== "" ? { label: response.label, info: typeof response.info === "string" ? response.info : "" } : null;
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { status?: unknown }).status === 404) return null;
    throw error;
  }
}
