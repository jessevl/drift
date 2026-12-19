/**
 * @file photosContextStore.ts
 * @description Where a photo was opened from: the Photos timeline's items, filter and zoom. Quick Look over a photo opened there steps through the timeline, shows Photos behind it (with the same filter and zoom), and closing returns to Photos at that photo instead of the photo's folder.
 * Used by: PhotosView (sets and reads it), FileQuickLookRoute.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { BBox } from '@/api/mapApi';
import type { MediaFilter } from '@/api/mediaApi';
import type { Item } from '@/items/types';
import { rememberUnsynced } from '@/items/unsyncedItems';
import { syncSettled } from '@/lib/syncSettled';
import { DEFAULT_ZOOM, photosHref, type Zoom } from '@/lib/photosZoom';

/** The map as it was when a photo of its cell sheet was opened: Quick Look shows it behind and closing returns to it, same view, same open sheet. */
export interface MapReturn {
  /** The map's link query (year, filter, dates, album). */
  search: Record<string, string | undefined>;
  center: [number, number];
  /** Leaflet's zoom. */
  zoom: number;
  sheet: { title: string; box: BBox | null; place?: string; region: BBox; key: string };
}

interface PhotosContextState {
  /** Set while a file opened from Photos (or from the map's cell sheet, then `map` is set) is showing; cleared when its Quick Look route is left. */
  origin: { items: Item[]; map?: MapReturn; /** The timeline holds more photos than these (only a window is loaded), so Quick Look cannot say "n of N". */ partial?: boolean } | null;
  /** The view the map page starts from (the page takes it once, when it mounts). */
  mapRestore: MapReturn | null;
  setMapRestore: (view: MapReturn | null) => void;
  /** The filter Photos was showing, restored when it comes back from Quick Look. */
  filter: MediaFilter;
  /** The zoom level Photos was showing. */
  zoom: Zoom;
  /** What Photos' search had typed (empty: none). */
  query: string;
  /** The person and By picture of that search, restored with it. */
  person: string | null;
  byPicture: boolean;
  /** The photo Photos scrolls to when it shows: the one last viewed. */
  focusId: string | null;
  /** Its capture time, so Photos can load the right part of the timeline when that part is not loaded. */
  focusAt: string | null;
  /** Counts changes the timeline cannot see (a burst's cover changed, frames were discarded): Photos reloads its window when it moves. */
  revision: number;
  /** The counts (pane rows, the footer line, the scrubber) are stale; the timeline's photos are not. Bumps now and again once the writes reached the server. */
  countsRevision: number;
  countsChanged: () => void;
  changed: () => void;
  /** A photo's row changed in place (a restored version, a saved edit): the timeline swaps its tile at once. */
  patched: { seq: number; item: Item } | null;
  patchItem: (item: Item) => void;
  openFrom: (items: readonly Item[], id: string, map?: MapReturn, partial?: boolean) => void;
  setView: (filter: MediaFilter, zoom: Zoom, query?: string, extra?: { person: string | null; byPicture: boolean }) => void;
  focus: (id: string | null) => void;
  clearOrigin: () => void;
}

/** The local capture time of a photo (what the timeline groups and jumps by). */
const localTime = (item: Item | undefined): string | undefined => (item ? item.takenLocal || item.takenAt : undefined);

export const usePhotosContextStore = create<PhotosContextState>()(
  devtools(
    (set) => ({
      origin: null,
      mapRestore: null,
      setMapRestore: (mapRestore) => set({ mapRestore }, false, 'setMapRestore'),
      filter: 'all',
      zoom: DEFAULT_ZOOM,
      query: '',
      person: null,
      byPicture: true,
      focusId: null,
      focusAt: null,
      revision: 0,
      countsRevision: 0,
      // A write (trash, restore, add to album) sits in the sync queue first: the server's counts are read again once it has been sent.
      countsChanged: () => {
        set((s) => ({ countsRevision: s.countsRevision + 1 }), false, 'countsChanged');
        void syncSettled().then(() => set((s) => ({ countsRevision: s.countsRevision + 1 }), false, 'countsChanged/settled'));
      },
      // The timeline's window reloads once the server has the change (an undo's restore is still queued when the toast is pressed).
      changed: () => {
        set((s) => ({ countsRevision: s.countsRevision + 1 }), false, 'changed');
        void syncSettled().then(() => set((s) => ({ revision: s.revision + 1, countsRevision: s.countsRevision + 1 }), false, 'changed/settled'));
      },
      patched: null,
      patchItem: (item) => set((s) => ({ patched: { seq: (s.patched?.seq ?? 0) + 1, item }, origin: s.origin ? { ...s.origin, items: s.origin.items.map((i) => (i.id === item.id ? item : i)) } : null }), false, 'patchItem'),
      openFrom: (items, id, map, partial) => {
        // Quick Look's route finds the photo in the stores at once, instead of asking the server for a record the timeline already holds.
        const opened = items.find((item) => item.id === id);
        if (opened) rememberUnsynced([opened]);
        set({ origin: { items: [...items], map, partial: partial === true }, mapRestore: map ?? null, focusId: id, focusAt: localTime(opened) ?? null }, false, 'openFrom');
      },
      setView: (filter, zoom, query = '', extra = { person: null, byPicture: true }) => set({ filter, zoom, query, person: extra.person, byPicture: extra.byPicture }, false, 'setView'),
      focus: (focusId) =>
        set((s) => ({ focusId, focusAt: focusId === null ? null : (localTime(s.origin?.items.find((item) => item.id === focusId)) ?? s.focusAt) }), false, 'focus'),
      clearOrigin: () => set({ origin: null }, false, 'clearOrigin'),
    }),
    { name: 'photosContextStore' },
  ),
);

/** The Photos link of the view Quick Look was opened from: its filter, search words, person and By picture. */
export function photosHrefOfContext(): string {
  const s = usePhotosContextStore.getState();
  return photosHref(s.filter, undefined, s.query, { person: s.person, byPicture: s.byPicture });
}
