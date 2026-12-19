/**
 * @file recentPlacesStore.ts
 * @description The places this person used lately on this device, per workspace (and, for every workspace, whether on a page they last added inside it or next to it): the folders they made something in or moved something to (`used`), the folders they opened (`opened`), and the last thing they made with the + (`lastAdd`, which a long press on the + repeats). Kept on the device only (`drift-recent-places`): no server field, and it works offline. Ids are folder ids ('' is the drive root); a place that has gone is dropped where the list is read (selectors/recentPlaces).
 * Used by: the create sheet and panel, the place picker, the title sheet, the + button's long press; fed by useCreate, the move action and the drive stage.
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import type { CreateMenuEntry } from '@/app/shell/createActions';

/** How many places each list keeps. */
const KEEP = 8;

export interface LastAdd {
  entry: Pick<CreateMenuEntry, 'id' | 'label' | 'type'>;
  /** The folder it went to ('' is the root). */
  parent: string;
}

interface WorkspacePlaces {
  used: string[];
  opened: string[];
  lastAdd?: LastAdd;
}

interface RecentPlacesState {
  byWorkspace: Record<string, WorkspacePlaces>;
  /** On a page, whether the + last made something inside it or next to it, by view; the sheet starts there next time. */
  pageSideByView: Record<string, 'inside' | 'next'>;
  setPageSide: (view: string, side: 'inside' | 'next') => void;
  /** A folder something was made in or moved to. */
  recordUse: (workspace: string, folderId: string) => void;
  /** A folder the person opened. */
  recordOpen: (workspace: string, folderId: string) => void;
  /** The last thing made with the +, for "add again". */
  recordAdd: (workspace: string, add: LastAdd) => void;
}

const EMPTY: WorkspacePlaces = { used: [], opened: [] };

const front = (list: readonly string[], id: string): string[] => [id, ...list.filter((other) => other !== id)].slice(0, KEEP);

export const useRecentPlacesStore = create<RecentPlacesState>()(
  devtools(
    persist(
      (set) => {
        const patch = (workspace: string, change: (current: WorkspacePlaces) => WorkspacePlaces) =>
          set((state) => ({ byWorkspace: { ...state.byWorkspace, [workspace]: change(state.byWorkspace[workspace] ?? EMPTY) } }));
        return {
          byWorkspace: {},
          pageSideByView: {},
          setPageSide: (view, side) => set((state) => (state.pageSideByView[view] === side ? state : { pageSideByView: { ...state.pageSideByView, [view]: side } })),
          recordUse: (workspace, folderId) => patch(workspace, (current) => ({ ...current, used: front(current.used, folderId) })),
          recordOpen: (workspace, folderId) => patch(workspace, (current) => (current.opened[0] === folderId ? current : { ...current, opened: front(current.opened, folderId) })),
          recordAdd: (workspace, add) => patch(workspace, (current) => ({ ...current, lastAdd: add, used: front(current.used, add.parent) })),
        };
      },
      { name: 'drift-recent-places', version: 1 },
    ),
    { name: 'RecentPlacesStore' },
  ),
);

export function placesOfWorkspace(state: RecentPlacesState, workspace: string | null | undefined): WorkspacePlaces {
  return (workspace ? state.byWorkspace[workspace] : undefined) ?? EMPTY;
}
