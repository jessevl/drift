/**
 * @file MapPage.tsx
 * @description The map view (`/drive/photos/map`, where the pane's Places row lands): photos as round clusters on a map that fills the stage, the Year and Filter pills in the docked bar, a floating place search with the full Places list one button away, a small dismissible hint for photos without a location, and a sheet for the cell or place you opened (compact, at the bottom; a sheet on a phone). A photo opened from the sheet shows this map behind Quick Look (`backdrop`), and closing it comes back to the same view and sheet. A click on a cluster frames it and lists all of its photos at once; photos waiting for a position (chosen in the timeline with "Choose on the map") take the next click. Lazy chunk: the route loads this file, and it loads Leaflet.
 * Used by: the route drive.photos_.map.tsx.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearch } from "@tanstack/react-router";
import { toastError, toastSuccess } from "@frameer/components";
import { fetchPhotosSettings, type PhotosSettings } from "@/api/packsApi";
import { fetchMediaSummary } from "@/api/mediaApi";
import { setMediaLocation, type GeoCluster, type GeoList, type GeoPoint, type PlaceNode } from "@/api/mapApi";
import { photosHref } from "@/lib/photosZoom";
import { X } from "@/items/icons/lucide";
import { usePhotosContextStore, type MapReturn } from "@/stores/photosContextStore";
import { useLocationStore } from "@/stores/locationStore";
import { useNewAlbumStore } from "@/stores/newAlbumStore";
import { useStageText } from "@/stores/stageStatsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { CellSheet, type SheetTarget } from "./CellSheet";
import { MapCanvas, type Background, type MapHandle, type MapViewport } from "./MapCanvas";
import { AppLink } from "@frameer/shell/AppLink";
import { footerText, nearRule, photoCount, pointBox } from "./mapModel";
import { filtersOf, mapHref, parseMapSearch, yearChips, type MapSearch } from "./mapSearch";
import { PlacePicker } from "./PlacePicker";
import { useMapData } from "./useMapData";
import { useMapTools } from "./useMapTools";
import { BAR_MATERIAL } from "../surface";

/** Until the setting is known nothing is drawn (an outline-only server must not see a tile request); an unreadable setting means no network. */
function backgroundOf(settings: PhotosSettings | null | undefined): Background | null {
  if (settings === undefined) return null;
  return settings?.basemap.mode === "osm" ? "osm" : "outline";
}

/** The box that holds the cells of all clusters (not their centres: a cluster's centre can lie where there is no photo). */
const union = (clusters: readonly GeoCluster[]): [number, number, number, number] | null => {
  if (clusters.length === 0) return null;
  let [w, s, e, n] = [180, 90, -180, -90];
  for (const c of clusters) {
    w = Math.min(w, c.box[0]);
    e = Math.max(e, c.box[2]);
    s = Math.min(s, c.box[1]);
    n = Math.max(n, c.box[3]);
  }
  return [w, s, e, n];
};

export default function MapPage({ backdrop = false }: { backdrop?: boolean }) {
  const router = useRouter();
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  // Coming back from Quick Look: the view, the filters and the open sheet it left (read once, then dropped from the store).
  const [restore] = useState(() => usePhotosContextStore.getState().mapRestore);
  useEffect(() => {
    if (restore && !backdrop) usePhotosContextStore.getState().setMapRestore(null);
  }, [restore, backdrop]);
  const urlSearch = parseMapSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const search = backdrop && restore ? parseMapSearch(restore.search) : urlSearch;
  const searchKey = JSON.stringify(search);
  const handle = useRef<MapHandle>(null);
  const [settings, setSettings] = useState<PhotosSettings | null | undefined>(undefined);
  const [years, setYears] = useState<number[]>([]);
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  // The sheet belongs to the filters it was opened under; other filters show no sheet (no reset inside an effect).
  const [sheetState, setSheetState] = useState<{ target: SheetTarget; forKey: string } | null>(() => (restore ? { target: restore.sheet, forKey: JSON.stringify(search) } : null));
  const [listOpen, setListOpen] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [pending, setPending] = useState<{ lat: number; lon: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(false);
  const fitted = useRef(restore !== null);
  const pin = useLocationStore((s) => s.pin);

  useEffect(() => {
    void fetchPhotosSettings().then(setSettings, () => setSettings(null));
  }, []);
  useEffect(() => {
    if (!workspace) return;
    void fetchMediaSummary(workspace, { filter: "places" }).then(
      (summary) => setYears([...new Set(summary.months.map((m) => Number(m.month.slice(0, 4))))]),
      () => setYears([]),
    );
  }, [workspace]);

  const chips = useMemo(() => yearChips(years), [years]);
  const filters = useMemo(() => filtersOf(search, chips.earlierBefore), [search, chips.earlierBefore]);
  const data = useMapData(workspace, viewport, filters);
  const background = useMemo(() => backgroundOf(settings), [settings]);

  // Another set of filters is another map: close the sheet and fit the new photos once.
  const lastKey = useRef(searchKey);
  useEffect(() => {
    if (lastKey.current === searchKey) return;
    lastKey.current = searchKey;
    fitted.current = false;
  }, [searchKey]);
  const sheet = sheetState?.forKey === searchKey ? sheetState.target : null;
  const setSheet = (target: SheetTarget | null) => setSheetState(target ? { target, forKey: searchKey } : null);
  useEffect(() => {
    if (fitted.current || !data.loaded) return;
    const box = union(data.clusters);
    if (!box) return;
    fitted.current = true;
    handle.current?.fitBox(box);
  }, [data.loaded, data.clusters]);

  const go = useCallback((next: MapSearch) => router.history.replace(mapHref(next)), [router]);
  const tools = useMapTools({
    filter: search.filter,
    onFilter: (filter) => go({ ...search, filter }),
    year: { years: chips.years, earlier: chips.earlierBefore !== null, value: search.year, onChange: (year) => go({ ...search, year, from: undefined, to: undefined }) },
    waiting: pin?.ids.length ?? 0,
    onSetLocation: () => toastSuccess("Click the map to place the photos"),
  });

  const returnTo = useCallback(
    (): MapReturn => ({
      search: { ...search },
      center: viewport?.center ?? [30, 10],
      zoom: (viewport?.zoom ?? 1) + 1,
      sheet: sheetState?.target ?? { title: "", box: null, region: [-180, -90, 180, 90], key: "" },
    }),
    [search, viewport, sheetState],
  );
  const countries = data.places?.places.length ?? 0;
  const placed = data.places?.places.reduce((sum, p) => sum + p.count, 0) ?? 0;
  useStageText(data.places ? footerText(placed, countries) : "");

  // The whole group, at any zoom: the sheet keeps the cell's box even when the closer view splits it into smaller clusters.
  const onCluster = (cluster: GeoCluster) => {
    handle.current?.fitBox(cluster.box);
    setSheet({ title: cluster.place ?? "", box: cluster.box, region: cluster.box, key: cluster.key });
  };
  const onPoint = (point: GeoPoint) => {
    const box = pointBox(point.lat, point.lon);
    setSheet({ title: "", box, region: box, key: point.item.id });
  };
  const onPlace = (node: PlaceNode) => {
    setListOpen(false);
    handle.current?.fitBox(node.box);
    setSheet({ title: node.label, box: null, place: node.key, region: node.box, key: node.key });
  };
  // The timeline scrolls to the newest photo of the cell (the same focus Quick Look leaves behind) under the Places filter.
  const onTimeline = (list: GeoList) => {
    const newest = list.items[0];
    if (newest) usePhotosContextStore.setState({ focusId: newest.id, focusAt: newest.takenLocal || newest.takenAt });
    router.history.push(photosHref("places", "days"));
  };
  const onSmartAlbum = (list: GeoList, target: SheetTarget) =>
    useNewAlbumStore.getState().show("smart", { name: list.place || target.title || "Photos here", rules: [nearRule(target.region, list.place || target.title || "Here")] });

  const confirmPin = async () => {
    if (!workspace || !pin || !pending) return;
    setSaving(true);
    try {
      const result = await setMediaLocation(workspace, pin.ids, pending.lat, pending.lon);
      toastSuccess(`Location set for ${photoCount(result.updated)}${result.place ? ` · ${result.place}` : ""}`);
      pin.onDone?.();
      useLocationStore.getState().clearPin();
      setPending(null);
      data.refresh();
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not set the location");
    } finally {
      setSaving(false);
    }
  };
  const cancelPin = () => {
    useLocationStore.getState().clearPin();
    setPending(null);
  };

  const empty = data.loaded && data.places !== null && placed === 0 && data.total === 0;
  const hint = data.places?.unplaced ?? 0;
  return (
    <div data-testid="map-page" className="relative h-full">
      <h1 id="stage-title" className="sr-only">
        Places
      </h1>
      <section aria-label="Map of your photos" className="absolute inset-0 overflow-hidden bg-[var(--paper-3)]">
        {unavailable ? (
          <p className="absolute inset-0 m-0 flex items-center justify-center px-8 text-center text-sm text-[var(--ink-2)]">
            The map could not start in this browser. The Places list shows the same photos.
          </p>
        ) : background ? (
          <MapCanvas
            ref={handle}
            background={background}
            clusters={data.clusters}
            points={data.points}
            currentBox={sheet?.region ?? null}
            picking={pin !== null}
            initialView={restore ? { center: restore.center, zoom: restore.zoom } : null}
            onViewport={setViewport}
            onCluster={onCluster}
            onPoint={onPoint}
            onPick={(lat, lon) => setPending({ lat, lon })}
            onUnavailable={() => setUnavailable(true)}
          />
        ) : null}
        {empty ? (
          <p data-testid="map-empty" className="pointer-events-none absolute inset-x-0 top-1/3 m-0 px-8 text-center text-sm text-[var(--ink-2)]">
            No photos with a location here. Photos from a phone carry one; for the others, select them in the timeline and choose Set location.
          </p>
        ) : null}
        {data.failed ? (
          <p role="alert" className="absolute left-1/2 top-16 m-0 -translate-x-1/2 rounded-full float-surface px-3 py-1 text-[13px] text-[var(--ink-2)]">
            Could not load the photos. Move the map to try again.
          </p>
        ) : null}
        <PlacePicker places={data.places?.places ?? null} currentKey={sheet?.place ?? null} open={listOpen} onOpen={setListOpen} onChoose={onPlace} />
        <div className={`absolute right-3.5 top-3.5 flex flex-col rounded-xl ${BAR_MATERIAL} shadow-[var(--shadow-float)] max-md:top-16`}>
          <button type="button" aria-label="Zoom in" onClick={() => handle.current?.zoomIn()} className="h-9 w-9 cursor-pointer rounded-t-xl border-0 bg-transparent text-lg text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            +
          </button>
          <span aria-hidden="true" className="h-px bg-[var(--line)]" />
          <button type="button" aria-label="Zoom out" onClick={() => handle.current?.zoomOut()} className="h-9 w-9 cursor-pointer rounded-b-xl border-0 bg-transparent text-lg text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
            −
          </button>
        </div>
        {pin ? (
          <div role="status" data-testid="pin-bar" className="absolute inset-x-4 bottom-8 z-10 mx-auto flex max-w-md items-center gap-3 rounded-full float-surface py-1.5 pl-4 pr-1.5 text-[13px] text-[var(--ink)]">
            <span className="min-w-0 flex-1">
              {pending ? `Put ${photoCount(pin.ids.length)} at ${pending.lat.toFixed(4)}, ${pending.lon.toFixed(4)}?` : `Click the map to place ${photoCount(pin.ids.length)}`}
            </span>
            {pending ? (
              <button type="button" disabled={saving} onClick={() => void confirmPin()} className="h-8 cursor-pointer rounded-full border-0 bg-[var(--coral-strong)] px-3.5 text-[13px] font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                Set location
              </button>
            ) : null}
            <button type="button" onClick={cancelPin} className="h-8 cursor-pointer rounded-full border border-[var(--line-2)] bg-transparent px-3.5 text-[13px] text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
              Cancel
            </button>
          </div>
        ) : null}
        {hint > 0 && !hintDismissed && !sheet && !pin ? (
          <div data-testid="unplaced-hint" className="absolute bottom-8 left-3.5 z-10 flex max-w-[calc(100%-1.75rem)] items-center gap-2 rounded-full float-surface py-1 pl-3.5 pr-1 text-[13px] text-[var(--ink)]">
            <span>
              {hint.toLocaleString()} {hint === 1 ? "photo has" : "photos have"} no location
            </span>
            <AppLink href={photosHref("nolocation")} className="whitespace-nowrap text-[var(--coral-ink)]">
              Set a location for them
            </AppLink>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setHintDismissed(true)}
              className="flex h-7 w-7 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {workspace && sheet && !backdrop ? (
          <CellSheet workspace={workspace} target={sheet} filters={filters} onClose={() => setSheet(null)} onTimeline={onTimeline} onSmartAlbum={onSmartAlbum} onChanged={data.refresh} returnTo={returnTo} />
        ) : null}
      </section>
      {tools}
    </div>
  );
}
