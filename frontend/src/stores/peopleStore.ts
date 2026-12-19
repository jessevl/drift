/**
 * @file peopleStore.ts
 * @description Display names of the people in the open workspace, so a listing can show who changed an item. Loaded once per workspace; a name that is not known reads "Someone".
 * Used by: the avatar in the listing rows, the People filter.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchPeople } from '@/api/peopleApi';

interface PeopleState {
  names: Record<string, string>;
  /** The workspace the names belong to. */
  workspace: string | null;
  load: (workspace: string) => Promise<void>;
}

export const usePeopleStore = create<PeopleState>()(
  devtools(
    (set, get) => ({
      names: {},
      workspace: null,
      load: async (workspace) => {
        if (get().workspace === workspace) return;
        set({ workspace, names: {} }, false, 'load/start');
        try {
          const people = await fetchPeople(workspace);
          if (get().workspace === workspace) set({ names: Object.fromEntries(people.map((p) => [p.id, p.name])) }, false, 'load');
        } catch {
          // Offline: names stay unknown until the next load.
          set({ workspace: null }, false, 'load/failed');
        }
      },
    }),
    { name: 'PeopleStore' },
  ),
);

/** The name of a user, or "Someone". */
export const selectPersonName = (id: string) => (state: PeopleState): string => state.names[id] ?? 'Someone';
