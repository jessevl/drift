/**
 * @file navigationStore.ts
 * @description Which tab of the side panel is shown, and whether the panel is open. Both are remembered on this device.
 * Based on planneer@a73f6b2:frontend/src/stores/navigationStore.ts
 *
 * The selected page and the task filter are the route's. The storage key is `drift-navigation`.
 * Used by: the side panel, the tools pill.
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';

interface NavigationState {
  sidePanelOpen: boolean;
  /** The user closed the panel on purpose this session: selecting a task then opens the edit dialog instead of the panel. */
  sidePanelDismissed: boolean;

  setSidePanelOpen: (open: boolean) => void;
  toggleSidePanel: () => void;
}

export const useNavigationStore = create<NavigationState>()(
  devtools(
    persist(
      (set) => ({
        sidePanelOpen: false,
        sidePanelDismissed: false,
        setSidePanelOpen: (sidePanelOpen) => set({ sidePanelOpen, sidePanelDismissed: !sidePanelOpen }, false, 'setSidePanelOpen'),
        toggleSidePanel: () => set((s) => ({ sidePanelOpen: !s.sidePanelOpen, sidePanelDismissed: s.sidePanelOpen }), false, 'toggleSidePanel'),
      }),
      { name: 'drift-navigation', version: 1, partialize: ({ sidePanelOpen }) => ({ sidePanelOpen }) },
    ),
    { name: 'NavigationStore' },
  ),
);
