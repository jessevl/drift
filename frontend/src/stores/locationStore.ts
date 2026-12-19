/**
 * @file locationStore.ts
 * @description "Set location": which photos are waiting for a position and how it is being chosen. `request` opens the dialog (a place search, or "Choose on the map"); `pin` is the choice made on the map, which the map page reads to take the next click as the position. `onDone` lets the view that asked refresh.
 * Used by: the Photos selection pill, SetLocationDialog (items/location), the map page.
 */
import { create } from "zustand";
import { devtools } from "zustand/middleware";

interface Target {
  ids: string[];
  onDone: (() => void) | null;
}

interface LocationState {
  /** The dialog is open for these photos. */
  request: Target | null;
  /** The map is waiting for a click to place these photos. */
  pin: Target | null;
  ask: (ids: readonly string[], onDone?: () => void) => void;
  startPin: () => void;
  close: () => void;
  clearPin: () => void;
}

export const useLocationStore = create<LocationState>()(
  devtools(
    (set) => ({
      request: null,
      pin: null,
      ask: (ids, onDone) => set({ request: { ids: [...ids], onDone: onDone ?? null } }, false, "ask"),
      startPin: () => set((s) => ({ pin: s.request, request: null }), false, "startPin"),
      close: () => set({ request: null }, false, "close"),
      clearPin: () => set({ pin: null }, false, "clearPin"),
    }),
    { name: "locationStore" },
  ),
);
