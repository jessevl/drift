/**
 * @file drive.photos_.map.tsx
 * @description The `/drive/photos/map` route: the Places map of Photos. Its query (`year`, `filter`, `from`, `to`, `album`) is validated here; the page and Leaflet are one lazy chunk (MapRoute), so nothing of the map is in the entry.
 */
import { createFileRoute } from '@tanstack/react-router';
import { MapRoute } from '@/features/drive/photos/map/MapRoute';
import { parseMapSearch } from '@/features/drive/photos/map/mapSearch';

export const Route = createFileRoute('/drive/photos_/map')({
  validateSearch: (raw: Record<string, unknown>) => parseMapSearch(raw),
  component: MapRoute,
});
