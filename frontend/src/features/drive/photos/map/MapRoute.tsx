/**
 * @file MapRoute.tsx
 * @description The map route's component: the page and Leaflet load together on first use, so nothing of the map is in the entry chunk. `backdrop` is the map shown behind Quick Look when a photo of its cell sheet is open.
 * Used by: the route drive.photos_.map.tsx, FileQuickLookRoute.
 */
import { lazy, Suspense } from "react";

const MapPage = lazy(() => import("./MapPage"));

export function MapRoute({ backdrop = false }: { backdrop?: boolean }) {
  return (
    <Suspense fallback={null}>
      <MapPage backdrop={backdrop} />
    </Suspense>
  );
}
