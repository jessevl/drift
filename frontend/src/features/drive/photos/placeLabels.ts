/**
 * @file placeLabels.ts
 * @description The wording of places in the timeline: the line next to a day header ("Lisbon, Portugal", or "Lisbon, Portugal and 2 more places" when the day has several), and the subtitle of a month card ("Lisbon, Porto and 2 more").
 * Used by: usePlaceLabels, tests.
 */
import type { PlaceCount } from "@/api/placesApi";

/** One place when every named, geotagged photo of the day is from it; otherwise the busiest and a count of the others. */
export function dayPlaceLabel(places: readonly PlaceCount[] | undefined): string {
  if (!places || places.length === 0) return "";
  const [first] = places;
  if (!first || places.length === 1) return first?.place ?? "";
  const others = places.length - 1;
  return `${first.place} and ${others} more ${others === 1 ? "place" : "places"}`;
}

/** "Lisbon" from "Lisbon, Portugal". */
function cityOf(place: string): string {
  return place.split(",")[0]?.trim() ?? place;
}

/** The two busiest cities of a month, and how many more there were. */
export function monthPlaceLabel(places: readonly PlaceCount[] | undefined): string {
  if (!places || places.length === 0) return "";
  const cities = [...new Set(places.map((p) => cityOf(p.place)))];
  const shown = cities.slice(0, 2).join(", ");
  return cities.length > 2 ? `${shown} and ${cities.length - 2} more` : shown;
}
