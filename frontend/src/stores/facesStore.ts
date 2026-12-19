/**
 * @file facesStore.ts
 * @description People and faces state of the open workspace: its People settings (on or off, the one-time notice) and how many named people it has, loaded once per workspace and refreshed after a change, so the Photos pane, the timeline's notice, Quick Look and the People pages agree without each asking the server.
 * Used by: the Photos pane, the People notice, the People pages, Quick Look's People section, Settings › Compass (People and faces) and Settings › Photos (Faces found).
 */
import { create } from "zustand";
import { devtools } from "zustand/middleware";
import { fetchPeopleList, fetchPeopleSettings, type PeopleSettings } from "@/api/facesApi";

interface FacesState {
  workspace: string | null;
  settings: PeopleSettings | null;
  /** Named people (not hidden), once the list has been read. */
  namedCount: number | null;
  /** Loads the settings (and, when People is on, the number of named people) unless they are already for this workspace. */
  ensure: (workspace: string) => void;
  /** Reads both again (after a rename, a merge, a turn-off). */
  refresh: (workspace: string) => Promise<void>;
  setSettings: (workspace: string, settings: PeopleSettings) => void;
}

let inFlight: string | null = null;

export const useFacesStore = create<FacesState>()(
  devtools(
    (set, get) => ({
      workspace: null,
      settings: null,
      namedCount: null,
      ensure: (workspace) => {
        if (get().workspace === workspace || inFlight === workspace) return;
        void get().refresh(workspace);
      },
      refresh: async (workspace) => {
        inFlight = workspace;
        try {
          const settings = await fetchPeopleSettings(workspace);
          let namedCount: number | null = null;
          if (settings.enabled) {
            namedCount = await fetchPeopleList(workspace).then(
              (list) => list.people.length,
              () => null,
            );
          }
          set({ workspace, settings, namedCount }, false, "refresh");
        } catch {
          // An older server without People, or offline: People stays hidden.
          set({ workspace, settings: null, namedCount: null }, false, "refresh-failed");
        } finally {
          if (inFlight === workspace) inFlight = null;
        }
      },
      setSettings: (workspace, settings) => set((s) => ({ workspace, settings, namedCount: s.workspace === workspace ? s.namedCount : null }), false, "setSettings"),
    }),
    { name: "FacesStore" },
  ),
);

/** People is on in the workspace the store holds. */
export const selectPeopleOn = (s: Pick<FacesState, "workspace" | "settings">, workspace: string | null): boolean =>
  workspace !== null && s.workspace === workspace && (s.settings?.enabled ?? false);
