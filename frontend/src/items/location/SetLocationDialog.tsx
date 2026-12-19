/**
 * @file SetLocationDialog.tsx
 * @description The "Set location" dialog for photos without GPS (or with a wrong one): search a city of the server's offline table and pick it, or "Choose on the map", which hands the photos to the map view to take the next click as their position. Writes lat and lon with `meta.geoSource = "manual"`; the file itself is never touched.
 * Used by: ItemOverlays (opened from the Photos selection pill).
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toastError, toastSuccess } from "@frameer/components";
import { setMediaLocation } from "@/api/mapApi";
import { searchCities, type City } from "@/api/placesApi";
import { MapPin } from "@/items/icons/lucide";
import { MAP_HREF } from "@/lib/photosZoom";
import { useLocationStore } from "@/stores/locationStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const ROW =
  "flex w-full items-center gap-2.5 rounded-xl border-0 bg-transparent px-3 py-2 text-left text-sm text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]";

/** Mounted only while a request is open, so every opening starts with an empty search. */
export function SetLocationDialog() {
  const request = useLocationStore((s) => s.request);
  return request ? <Dialog ids={request.ids} onDone={request.onDone} /> : null;
}

function Dialog({ ids, onDone }: { ids: readonly string[]; onDone: (() => void) | null }) {
  const router = useRouter();
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<City[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const close = () => useLocationStore.getState().close();

  useEffect(() => {
    input.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") useLocationStore.getState().close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      searchCities(text).then(
        (cities) => live && setFound(cities),
        () => live && setFound([]),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  const choose = async (city: City) => {
    if (!workspace || busy) return;
    setBusy(true);
    try {
      const result = await setMediaLocation(workspace, ids, city.lat, city.lon);
      close();
      toastSuccess(`Location set for ${result.updated === 1 ? "1 photo" : `${result.updated.toLocaleString()} photos`}${result.place ? ` · ${result.place}` : ""}`);
      onDone?.();
    } catch (error) {
      toastError(error instanceof Error ? error.message : "Could not set the location");
      setBusy(false);
    }
  };
  const onMap = () => {
    useLocationStore.getState().startPin();
    router.history.push(MAP_HREF);
  };
  const text = query.trim();
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-[var(--scrim)] px-4 pt-[14vh]" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Set location"
        data-testid="set-location"
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[60vh] w-full max-w-md flex-col gap-1 rounded-[var(--radius-card)] bg-[var(--paper)] p-2 shadow-[var(--shadow-float)]"
      >
        <h2 className="m-0 px-3 pb-1 pt-2 text-[15px] font-semibold text-[var(--ink)]">
          Set location for {ids.length === 1 ? "1 photo" : `${ids.length.toLocaleString()} photos`}
        </h2>
        <input
          ref={input}
          aria-label="Search a city"
          placeholder="City, region or country"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mx-2 mb-1 h-9 rounded-[10px] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        />
        <ul aria-label="Cities" className="m-0 flex min-h-0 list-none flex-col overflow-auto p-0">
          {found.map((city) => (
            <li key={`${city.city}-${city.countryCode}-${city.lat}`}>
              <button type="button" disabled={busy} onClick={() => void choose(city)} className={ROW}>
                <MapPin className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" />
                <span className="truncate">{city.city}</span>
                <span className="ml-auto flex-none text-xs text-[var(--ink-2)]">{city.country}</span>
              </button>
            </li>
          ))}
          {text.length >= 2 && found.length === 0 ? <li className="px-3 py-2 text-[13px] text-[var(--ink-2)]">No city of that name.</li> : null}
          <li>
            <button type="button" onClick={onMap} className={`${ROW} font-medium text-[var(--coral-ink)]`}>
              <MapPin className="h-4 w-4 flex-none" aria-hidden="true" />
              Choose on the map…
            </button>
          </li>
        </ul>
      </div>
    </div>
  );
}
