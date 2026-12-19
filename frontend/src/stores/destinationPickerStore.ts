/**
 * @file destinationPickerStore.ts
 * @description Opens the destination picker: for Move to and Copy to (which items, which operation), or in its task-list mode to move tasks to a `.dtasks` file. The picker is rendered once, by the app shell.
 * The search text lives here, not in the dialog: the picker's chunk can still be loading when the dialog shows, and the
 * loading shell (`PickerShell`) and the picker then share what was typed.
 * So does an Enter pressed before the results for the typed text are in (`heldEnter`): the picker runs it once they
 * arrive. Typing on, or closing, drops it.
 * Used by: the item actions, the task menu, the destination picker and its loading shell.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';

export type PickerMode = 'move' | 'copy' | 'tasks' | 'upload' | 'choose';

interface DestinationPickerState {
  open: boolean;
  mode: PickerMode;
  items: Item[];
  /** In `tasks` mode: the tasks to move. */
  taskIds: string[];
  /** In `upload` mode: the files that came in through the share sheet. */
  files: File[];
  /** In `choose` mode: the dialog's title. */
  title: string;
  /** In `upload` and `choose` mode: called with the chosen folder id ('' is the root). */
  onChoose: ((folderId: string) => void) | null;
  /** What is typed in the dialog's search field. */
  query: string;
  setQuery: (query: string) => void;
  /** An Enter pressed before the results for `query` were in, waiting for them. Any change of the text drops it. */
  heldEnter: boolean;
  holdEnter: () => void;
  /** Takes the held Enter: true when there was one, which is then gone. */
  takeHeldEnter: () => boolean;
  request: (mode: 'move' | 'copy', items: Item[]) => void;
  /** Asks for a folder, for something that is not a move: a smart folder's location rule. */
  requestChoose: (title: string, onChoose: (folderId: string) => void) => void;
  /** Asks for the folder shared files go to. */
  requestUpload: (files: File[], onChoose: (folderId: string) => void) => void;
  /** Asks for the list to move these tasks to. */
  requestTasks: (taskIds: string[]) => void;
  close: () => void;
}

export const useDestinationPickerStore = create<DestinationPickerState>()(
  devtools(
    (set, get) => ({
      open: false,
      mode: 'move',
      items: [],
      taskIds: [],
      files: [],
      title: '',
      onChoose: null,
      query: '',
      heldEnter: false,
      setQuery: (query) => set(query === get().query ? { query } : { query, heldEnter: false }, false, 'setQuery'),
      holdEnter: () => set({ heldEnter: true }, false, 'holdEnter'),
      takeHeldEnter: () => {
        if (!get().heldEnter) return false;
        set({ heldEnter: false }, false, 'takeHeldEnter');
        return true;
      },
      request: (mode, items) => set({ open: true, mode, items, taskIds: [], files: [], onChoose: null, query: '', heldEnter: false }, false, 'request'),
      requestUpload: (files, onChoose) => set({ open: true, mode: 'upload', items: [], taskIds: [], files, onChoose, query: '', heldEnter: false }, false, 'requestUpload'),
      requestChoose: (title, onChoose) => set({ open: true, mode: 'choose', items: [], taskIds: [], files: [], title, onChoose, query: '', heldEnter: false }, false, 'requestChoose'),
      requestTasks: (taskIds) => set({ open: true, mode: 'tasks', items: [], taskIds, files: [], onChoose: null, query: '', heldEnter: false }, false, 'requestTasks'),
      close: () => set({ open: false, items: [], taskIds: [], files: [], onChoose: null, query: '', heldEnter: false }, false, 'close'),
    }),
    { name: 'DestinationPickerStore' },
  ),
);
