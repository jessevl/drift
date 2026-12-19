/**
 * @file officePanelStore.ts
 * @description The side panel pages an open document editor adds beside Info (Word's Outline and Comments): their tabs, the one shown, and the element each page's content is drawn into. The editor registers its pages while it is open and portals their content into the elements; the side panel shows the tabs only while pages are registered.
 * Used by: OfficePanelTabs (the side panel), the Word pane's side panel pages (DocxSidePanel).
 */
import { create } from 'zustand';

export interface OfficePanelTab {
  id: string;
  label: string;
}

interface OfficePanelState {
  tabs: OfficePanelTab[];
  /** The page shown: `info` or one of the tabs. */
  active: string;
  /** Where each page's content goes, once the panel has drawn it. */
  targets: Record<string, HTMLElement | null>;
  open: (tabs: OfficePanelTab[]) => void;
  close: () => void;
  show: (id: string) => void;
  setTarget: (id: string, element: HTMLElement | null) => void;
}

export const useOfficePanelStore = create<OfficePanelState>()((set) => ({
  tabs: [],
  active: 'info',
  targets: {},
  open: (tabs) => set({ tabs, active: 'info' }),
  close: () => set({ tabs: [], active: 'info', targets: {} }),
  show: (active) => set({ active }),
  setTarget: (id, element) => set((state) => (state.targets[id] === element ? state : { targets: { ...state.targets, [id]: element } })),
}));
