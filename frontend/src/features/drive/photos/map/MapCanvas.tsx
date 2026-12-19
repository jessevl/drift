/**
 * @file MapCanvas.tsx
 * @description The Leaflet map: loads leaflet on demand (this file and the library are one lazy chunk, never in the entry), shows OpenStreetMap's raster tiles or the bundled outline (loaded only in that mode), reports the viewport after every move, draws the clusters and points as HTML markers (React portals into Leaflet divIcon elements, so the thumbnails, ThumbHash placeholders and focus rings are the app's own), and exposes zoom, fly-to-a-box and a click picker (for "Set location" with a pin) through a handle.
 * Used by: MapPage.
 *
 * Zoom numbers that leave this file are the web-map zoom of 512 px tiles (Leaflet's zoom minus one), which is what
 * GET /api/media/geo and the page's thresholds are written for. Only the markers of the clusters in view exist: a marker
 * whose cluster is gone from the answer is removed, one that stays is reused. In the dark theme a CSS filter on the tile
 * pane (never on the marker pane) darkens the map.
 */
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import type { GeoJSON, Map as LeafletMap, Marker, TileLayer } from "leaflet";
import { useIsDarkMode } from "@/app/hooks/useIsDarkMode";
import type { BBox, GeoCluster, GeoPoint } from "@/api/mapApi";
import { ClusterMarker } from "./ClusterMarker";
import { MAX_FLY_ZOOM, markerSize, paddedBox, spreadMarkers, type MarkerSpot } from "./mapModel";

/** What Leaflet takes as GeoJSON (its own types name the shape; the file is ours). */
type OutlineData = Parameters<typeof import("leaflet").geoJSON>[0];

export type Background = "osm" | "outline";

export interface MapViewport {
  bbox: BBox;
  /** 512 px tile zoom (Leaflet's zoom minus one). */
  zoom: number;
  /** [lat, lon] of the centre, for coming back to the same view. */
  center: [number, number];
}

export interface MapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  /** Fly to a box of photos (minLon, minLat, maxLon, maxLat). */
  fitBox: (box: BBox) => void;
}

interface MapCanvasProps {
  background: Background;
  clusters: readonly GeoCluster[];
  points: readonly GeoPoint[];
  /** The box of the cell or place whose sheet is open: markers inside it show as current. */
  currentBox: BBox | null;
  /** While set, a click on the map picks a position instead of nothing. */
  picking: boolean;
  onViewport: (viewport: MapViewport) => void;
  onCluster: (cluster: GeoCluster) => void;
  onPoint: (point: GeoPoint) => void;
  onPick: (lat: number, lon: number) => void;
  /** Start here instead of at the world (coming back from Quick Look). `zoom` is Leaflet's. */
  initialView?: { center: [number, number]; zoom: number } | null;
  /** Leaflet could not start: the page offers the Places list alone. */
  onUnavailable: () => void;
  ref?: Ref<MapHandle>;
}

interface Entry {
  key: string;
  element: HTMLElement;
}

const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
const OUTLINE_URL = "/map/world-outline.json";
/** The dark theme's look for light tiles: inverted, turned back to the right hues and softened. */
const DARK_TILES = "invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.88) saturate(0.55)";

const inBox = (box: BBox | null, lat: number, lon: number): boolean => box !== null && lat >= box[1] && lat <= box[3] && (box[0] <= box[2] ? lon >= box[0] && lon <= box[2] : lon >= box[0] || lon <= box[2]);

const reduced = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const token = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

export function MapCanvas({ background, clusters, points, currentBox, picking, onViewport, onCluster, onPoint, onPick, onUnavailable, initialView, ref }: MapCanvasProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const lib = useRef<typeof import("leaflet") | null>(null);
  const baseLayer = useRef<TileLayer | GeoJSON | null>(null);
  const markers = useRef(new Map<string, { marker: Marker; element: HTMLElement }>());
  const [entries, setEntries] = useState<Entry[]>([]);
  const [ready, setReady] = useState(false);
  const dark = useIsDarkMode();
  const initial = useRef(initialView);
  // The latest handlers, read from Leaflet's listeners without re-binding them.
  const handlers = useRef({ onViewport, onPick, picking, onUnavailable });
  useEffect(() => {
    handlers.current = { onViewport, onPick, picking, onUnavailable };
  });

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => mapRef.current?.zoomIn(1, { animate: !reduced() }),
      zoomOut: () => mapRef.current?.zoomOut(1, { animate: !reduced() }),
      fitBox: (box) => {
        const map = mapRef.current;
        if (!map) return;
        const [w, s, e, n] = box[0] > box[2] ? ([-180, box[1], 180, box[3]] as const) : paddedBox(box);
        map.fitBounds([[s, w], [n, e]], { padding: [60, 60], maxZoom: MAX_FLY_ZOOM + 1, animate: !reduced() });
      },
    }),
    [],
  );

  const report = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const b = map.getBounds();
    // For tests and bug reports: where the map is looking.
    if (container.current) container.current.dataset.view = `${map.getCenter().lat.toFixed(4)},${map.getCenter().lng.toFixed(4)},${map.getZoom()}`;
    handlers.current.onViewport({ bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], zoom: map.getZoom() - 1, center: [map.getCenter().lat, map.getCenter().lng] });
  }, []);

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    const host = container.current;
    if (!host) return;
    void (async () => {
      try {
        const [L] = await Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]);
        if (cancelled) return;
        lib.current = L;
        const map = L.map(host, {
          center: initial.current?.center ?? [30, 10],
          zoom: initial.current?.zoom ?? 2,
          minZoom: 2,
          maxZoom: 19,
          zoomControl: false,
          attributionControl: false,
          maxBounds: [[-85, -180], [85, 180]],
          maxBoundsViscosity: 1,
          zoomSnap: 0.5,
        });
        L.control.attribution({ prefix: false, position: "bottomright" }).addTo(map);
        mapRef.current = map;
        map.on("moveend", report);
        map.on("click", (event) => {
          if (handlers.current.picking) handlers.current.onPick(event.latlng.lat, event.latlng.wrap().lng);
        });
        setReady(true);
        report();
      } catch {
        if (!cancelled) handlers.current.onUnavailable();
      }
    })();
    const markerMap = markers.current;
    return () => {
      cancelled = true;
      for (const { marker } of markerMap.values()) marker.remove();
      markerMap.clear();
      mapRef.current?.remove();
      mapRef.current = null;
      baseLayer.current = null;
      setReady(false);
    };
  }, [report]);

  // The background: tiles from openstreetmap.org, or the outline (its file is fetched only in this mode). Re-run for the theme's colours.
  useEffect(() => {
    const map = mapRef.current;
    const L = lib.current;
    if (!ready || !map || !L) return;
    let live = true;
    const pane = map.getPane("tilePane");
    if (pane) pane.style.filter = background === "osm" && dark ? DARK_TILES : "";
    baseLayer.current?.remove();
    baseLayer.current = null;
    if (background === "osm") {
      const layer = L.tileLayer(OSM_TILES, { maxZoom: 19, attribution: OSM_CREDIT, keepBuffer: 1, updateWhenIdle: true, noWrap: true }).addTo(map);
      baseLayer.current = layer;
    } else {
      const land = token("--paper-2", "#FAF9F7");
      const line = token("--line-2", "#E0DBD3");
      void fetch(OUTLINE_URL)
        .then((r) => r.json() as Promise<OutlineData>)
        .then((data) => {
          if (!live) return;
          const renderer = L.canvas();
          const layer = L.geoJSON(data, {
            interactive: false,
            attribution: "Map data: Natural Earth",
            style: (feature) => (feature?.properties?.k === "border" ? { renderer, color: line, weight: 0.8, dashArray: "3 2", fill: false } : { renderer, color: line, weight: 0.8, fillColor: land, fillOpacity: 1 }),
          }).addTo(map);
          layer.bringToBack();
          baseLayer.current = layer;
        })
        .catch(() => undefined);
    }
    return () => {
      live = false;
    };
  }, [background, dark, ready]);

  useEffect(() => {
    const el = container.current;
    if (el) el.style.cursor = picking ? "crosshair" : "";
  }, [picking, ready]);

  // Markers: one Leaflet marker per cluster (or point) in the answer; the thumbnails are rendered into them as portals.
  useEffect(() => {
    const map = mapRef.current;
    const L = lib.current;
    if (!ready || !map || !L) return;
    const want = new Map<string, { lat: number; lon: number }>();
    for (const c of clusters) want.set(`c:${c.key}`, { lat: c.lat, lon: c.lon });
    points.forEach((p, i) => want.set(`p:${p.item.id}:${i}`, { lat: p.lat, lon: p.lon }));
    for (const [key, { marker }] of markers.current) {
      if (!want.has(key)) {
        marker.remove();
        markers.current.delete(key);
      }
    }
    for (const [key, pos] of want) {
      if (markers.current.has(key)) continue;
      const element = document.createElement("div");
      // The icon box has no size; the element centres itself on the position.
      element.style.cssText = "position:absolute;transform:translate(-50%,-50%)";
      const icon = L.divIcon({ html: element, className: "", iconSize: [0, 0], iconAnchor: [0, 0] });
      const marker = L.marker([pos.lat, pos.lon], { icon, keyboard: false, bubblingMouseEvents: false }).addTo(map);
      markers.current.set(key, { marker, element });
    }
    // Nearby markers never sit on top of each other: bigger ones stay, smaller ones move aside; redone after every zoom.
    const spread = () => {
      const spots: MarkerSpot[] = [];
      for (const [key, { marker, element }] of markers.current) {
        const cluster = key.startsWith("c:") ? clusters.find((c) => `c:${c.key}` === key) : undefined;
        const count = cluster?.count ?? 1;
        const p = map.latLngToContainerPoint(marker.getLatLng());
        spots.push({ key, x: p.x, y: p.y, r: markerSize(count) / 2 + 4, count });
        element.style.transform = "translate(-50%,-50%)";
      }
      for (const [key, { dx, dy }] of spreadMarkers(spots)) {
        const entry = markers.current.get(key);
        if (entry) entry.element.style.transform = `translate(-50%,-50%) translate(${dx}px,${dy}px)`;
      }
    };
    spread();
    map.on("zoomend", spread);
    // Only a changed set of markers renders again.
    setEntries((old) => {
      const next = [...markers.current].map(([key, { element }]) => ({ key, element }));
      return old.length === next.length && old.every((o, i) => o.key === next[i]?.key && o.element === next[i].element) ? old : next;
    });
    return () => {
      map.off("zoomend", spread);
    };
  }, [clusters, points, ready]);

  return (
    <>
      {/* Leaflet's panes carry z-indexes of 400 and more; isolating them keeps the page's own controls above the map. */}
      <div className="absolute inset-0 isolate">
        <div
          ref={container}
          data-testid="map-canvas"
          className="h-full w-full bg-[var(--paper-3)] [&_.leaflet-tile]:[backface-visibility:hidden] [&_.leaflet-tile]:outline [&_.leaflet-tile]:outline-1 [&_.leaflet-tile]:outline-transparent [&_.leaflet-control-attribution]:bg-[var(--paper)]/80 [&_.leaflet-control-attribution]:text-[11px] [&_.leaflet-control-attribution]:text-[var(--ink-2)] [&_.leaflet-control-attribution_a]:text-[var(--ink-2)]"
        />
      </div>
      {entries.map(({ key, element }) => {
        if (key.startsWith("c:")) {
          const cluster = clusters.find((c) => `c:${c.key}` === key);
          return cluster
            ? createPortal(
                <ClusterMarker cover={cluster.cover} count={cluster.count} place={cluster.place} current={inBox(currentBox, cluster.lat, cluster.lon)} onClick={() => onCluster(cluster)} />,
                element,
                key,
              )
            : null;
        }
        const index = Number(key.slice(key.lastIndexOf(":") + 1));
        const point = points[index];
        return point
          ? createPortal(<ClusterMarker cover={point.item} count={1} current={inBox(currentBox, point.lat, point.lon)} onClick={() => onPoint(point)} />, element, key)
          : null;
      })}
    </>
  );
}
