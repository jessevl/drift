/**
 * @file mapModel.ts
 * @description Small decisions of the map as pure functions: how big a cluster's marker is, the box around one photo, the sheet's date range and the phrases of the status line and the cluster's accessible name.
 * Used by: MapCanvas, MapPage, CellSheet.
 */
import type { BBox } from "@/api/mapApi";

/** The tightest zoom a click on a cluster flies to. */
export const MAX_FLY_ZOOM = 17;

/** Marker diameter in px: 44 for one photo up to 76 for thousands, on a log scale so a big city does not cover its neighbours. */
export function markerSize(count: number): number {
  return Math.round(Math.min(76, 44 + Math.log10(Math.max(1, count)) * 10));
}

const POINT_PAD = 0.00005;

/** The box that holds one photo's position, for listing the photos stacked on it. */
export function pointBox(lat: number, lon: number): BBox {
  return [lon - POINT_PAD, lat - POINT_PAD, lon + POINT_PAD, lat + POINT_PAD];
}

/** "312 photos", "1 photo". */
export function photoCount(n: number): string {
  return `${n.toLocaleString()} ${n === 1 ? "photo" : "photos"}`;
}

/** The accessible name of a cluster marker: "Sintra, Portugal, 312 photos". */
export function clusterLabel(place: string | undefined, count: number): string {
  return place ? `${place}, ${photoCount(count)}` : photoCount(count);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function dayParts(local: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(local);
  return match ? { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) } : null;
}

/** "8–9 November 2026", "30 October – 2 November 2026", "8 November 2026"; the local days, not converted. */
export function dateRangeLabel(from: string, to: string): string {
  const a = dayParts(from);
  const b = dayParts(to);
  if (!a || !b) return "";
  const month = (m: number) => MONTHS[m - 1] ?? "";
  if (a.y === b.y && a.m === b.m && a.d === b.d) return `${a.d} ${month(a.m)} ${a.y}`;
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${month(a.m)} ${a.y}`;
  if (a.y === b.y) return `${a.d} ${month(a.m)} – ${b.d} ${month(b.m)} ${a.y}`;
  return `${a.d} ${month(a.m)} ${a.y} – ${b.d} ${month(b.m)} ${b.y}`;
}

/** The footer: "9,426 photos with a location in 38 countries". */
export function footerText(photos: number, countries: number): string {
  if (photos === 0) return "No photos with a location yet";
  const where = countries > 0 ? ` in ${countries.toLocaleString()} ${countries === 1 ? "country" : "countries"}` : "";
  return `${photoCount(photos)} with a location${where}`;
}

/** The box a flight should cover: a flat one (one photo, or several at one spot) is widened to about 200 m so the camera stops at a street, never closer. */
export function paddedBox(box: BBox, minSpan = 0.002): BBox {
  const [w, s, e, n] = box;
  const padLon = Math.max(0, (minSpan - Math.abs(e - w)) / 2);
  const padLat = Math.max(0, (minSpan - Math.abs(n - s)) / 2);
  return [w - padLon, s - padLat, e + padLon, n + padLat];
}

/** The smart rule "near this place" for a box: its centre and half its diagonal in km, at least 1 and at most the engine's 2,000. */
export function nearRule(box: BBox, label: string): { field: "place"; op: "near"; value: { lat: number; lon: number; radiusKm: number; label: string } } {
  const [w, s, e, n] = box;
  const east = e < w ? e + 360 : e;
  const lat = (s + n) / 2;
  const lon = ((((w + east) / 2 + 180) % 360) + 360) % 360 - 180;
  const dLat = (n - s) * 111;
  const dLon = (east - w) * 111 * Math.cos((lat * Math.PI) / 180);
  const radiusKm = Math.min(2000, Math.max(1, Math.ceil(Math.hypot(dLat, dLon) / 2)));
  return { field: "place", op: "near", value: { lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4, radiusKm, label } };
}

/** A marker's centre on screen (px) and its radius. */
export interface MarkerSpot {
  key: string;
  x: number;
  y: number;
  r: number;
  /** Bigger groups keep their place; smaller ones give way. */
  count: number;
}

/** How far each marker moves so no two overlap: the biggest stay on their position; each smaller one takes the nearest free spot on rings around its own (a few px apart, 16 directions), so it moves as little as it can. Markers that touch nothing are absent from the result. */
export function spreadMarkers(spots: readonly MarkerSpot[]): Map<string, { dx: number; dy: number }> {
  const placed: { x: number; y: number; r: number }[] = [];
  const moved = new Map<string, { dx: number; dy: number }>();
  const free = (x: number, y: number, r: number) => placed.every((o) => Math.hypot(x - o.x, y - o.y) >= r + o.r);
  for (const spot of [...spots].sort((a, b) => b.count - a.count)) {
    let best = { dx: 0, dy: 0 };
    if (!free(spot.x, spot.y, spot.r)) {
      search: for (let ring = 1; ring <= 40; ring++) {
        const radius = ring * 6;
        // Start from below, where the next row of a map's cities usually is empty.
        for (let k = 0; k < 16; k++) {
          const angle = Math.PI / 2 + (k * Math.PI) / 8;
          const dx = Math.cos(angle) * radius;
          const dy = Math.sin(angle) * radius;
          if (free(spot.x + dx, spot.y + dy, spot.r)) {
            best = { dx, dy };
            break search;
          }
        }
      }
    }
    placed.push({ x: spot.x + best.dx, y: spot.y + best.dy, r: spot.r });
    if (best.dx !== 0 || best.dy !== 0) moved.set(spot.key, { dx: Math.round(best.dx), dy: Math.round(best.dy) });
  }
  return moved;
}
