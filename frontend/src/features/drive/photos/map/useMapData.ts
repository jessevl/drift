/**
 * @file useMapData.ts
 * @description Loads what the map shows: the clusters or points of the current viewport (debounced while the map moves, the last answer kept on screen until the next arrives, a stale request aborted, and the last answers kept by their viewport so going back to a view costs nothing) and the Places list for the current filters. `refresh` reloads both (after photos were given a location).
 * Used by: MapPage.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchGeo, fetchGeoPlaces, type GeoCluster, type GeoPlaces, type GeoPoint, type GeoResult, type MapFilters } from "@/api/mapApi";
import type { MapViewport } from "./MapCanvas";

const DEBOUNCE_MS = 150;
const CACHED_VIEWS = 12;

/** One viewport of one set of filters; the box is rounded to about 100 m so a map that settled twice on the same view hits. */
const viewKey = (filterKey: string, version: number, v: MapViewport): string =>
  `${filterKey}|${version}|${v.bbox.map((n) => n.toFixed(3)).join(",")}|${v.zoom.toFixed(2)}`;

export interface MapData {
  clusters: GeoCluster[];
  points: GeoPoint[];
  /** Photos in the viewport. */
  total: number;
  /** The first answer for the current filters has arrived. */
  loaded: boolean;
  failed: boolean;
  places: GeoPlaces | null;
  refresh: () => void;
}

export function useMapData(workspace: string | null, viewport: MapViewport | null, filters: MapFilters): MapData {
  const [answer, setAnswer] = useState<{ key: string; clusters: GeoCluster[]; points: GeoPoint[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [places, setPlaces] = useState<GeoPlaces | null>(null);
  const [version, setVersion] = useState(0);
  const sequence = useRef(0);
  const cache = useRef(new Map<string, GeoResult>());
  // Filters are compared by value: a new object with the same fields must not reload.
  const filterKey = JSON.stringify(filters);
  const stable = useMemo<MapFilters>(() => JSON.parse(filterKey) as MapFilters, [filterKey]);

  useEffect(() => {
    if (!workspace || !viewport) return;
    const mine = ++sequence.current;
    const key = `${workspace}|${viewKey(filterKey, version, viewport)}`;
    const hit = cache.current.get(key);
    if (hit) {
      // Taken out and put back: the map keeps its most recent views.
      cache.current.delete(key);
      cache.current.set(key, hit);
      setFailed(false);
      setAnswer({ key: filterKey, clusters: hit.clusters, points: hit.points, total: hit.total });
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      fetchGeo(workspace, viewport.bbox, viewport.zoom, stable, abort.signal).then(
        (result) => {
          if (mine !== sequence.current) return;
          cache.current.set(key, result);
          for (const oldest of cache.current.keys()) {
            if (cache.current.size <= CACHED_VIEWS) break;
            cache.current.delete(oldest);
          }
          setFailed(false);
          setAnswer({ key: filterKey, clusters: result.clusters, points: result.points, total: result.total });
        },
        () => mine === sequence.current && !abort.signal.aborted && setFailed(true),
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [workspace, viewport, stable, filterKey, version]);

  useEffect(() => {
    if (!workspace) return;
    let live = true;
    fetchGeoPlaces(workspace, stable).then(
      (result) => live && setPlaces(result),
      () => live && setPlaces(null),
    );
    return () => {
      live = false;
    };
  }, [workspace, stable, version]);

  // Another set of filters is another map: an answer for the old ones is not shown, so its markers do not linger.
  const geo = answer?.key === filterKey ? answer : null;

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return { clusters: geo?.clusters ?? [], points: geo?.points ?? [], total: geo?.total ?? 0, loaded: geo !== null, failed, places, refresh };
}
