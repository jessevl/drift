/**
 * @file smartUiStore.ts
 * @description Which smart folders are open in the rule editor (the full editor in the stage) or in the rules sheet of the side panel, and which one should put the cursor in its name field (a smart folder that was just made). The editor is a mode of the folder's own view, so this lives apart from the document.
 * Used by: the smart folder view, the "Edit rules" action and the create paths.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

interface SmartUiState {
  /** Ids whose editor is open. */
  editing: Record<string, true>;
  /** Ids whose rules are open as a sheet in the side panel. */
  sheet: Record<string, true>;
  openSheet: (id: string) => void;
  closeSheet: (id: string) => void;
  /** The id whose name field takes focus when its editor opens. */
  focusName: string | null;
  startEdit: (id: string, options?: { focusName?: boolean }) => void;
  stopEdit: (id: string) => void;
  clearFocusName: () => void;
}

export const useSmartUiStore = create<SmartUiState>()(
  devtools(
    (set) => ({
      editing: {},
      sheet: {},
      openSheet: (id) => set((s) => ({ sheet: { ...s.sheet, [id]: true } }), false, 'openSheet'),
      closeSheet: (id) =>
        set(
          (s) => {
            const sheet = { ...s.sheet };
            delete sheet[id];
            return { sheet };
          },
          false,
          'closeSheet',
        ),
      focusName: null,
      startEdit: (id, options) => set((s) => ({ editing: { ...s.editing, [id]: true }, focusName: options?.focusName ? id : s.focusName }), false, 'startEdit'),
      stopEdit: (id) =>
        set(
          (s) => {
            const editing = { ...s.editing };
            delete editing[id];
            return { editing, focusName: s.focusName === id ? null : s.focusName };
          },
          false,
          'stopEdit',
        ),
      clearFocusName: () => set({ focusName: null }, false, 'clearFocusName'),
    }),
    { name: 'SmartUiStore' },
  ),
);
