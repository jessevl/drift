/**
 * @file uiStore.ts
 * @description Shell UI state kept on this device: whether the pane is collapsed (and what full window hid), which folders and wiki nodes are expanded, and the open state of the command palette and the phone drawer.
 * Based on planneer@a73f6b2:frontend/src/stores/uiStore.ts
 *
 * Only what the shell needs; the storage key is `drift-ui`. The palette, drawer and shortcuts state is not persisted.
 * Used by: the rail, the panes, the command palette.
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import type { ItemFilters } from '@/items/viewSettings';

interface UIState {
  /** The pane next to the rail is hidden (the pane shortcut toggles it). */
  paneCollapsed: boolean;
  /** The floating pane (compact windows, or a collapsed pane on a wide one) is showing. It starts closed. */
  compactPaneOpen: boolean;
  /** The floating pane was opened by hovering the rail, so leaving it closes it again; the shortcut pins it until the next toggle. */
  compactPaneHover: boolean;
  /** Ids of the drive folders that are open in the pane tree. */
  expandedFolders: string[];
  /** Keys of the wiki nodes that are open in the Pages pane. */
  expandedWiki: string[];
  /** Ids of the folders the user closed in the Tasks, Whiteboards and Bases trees; folders there are open by default. */
  collapsedTree: string[];
  /** The type panes list folders that hold no item of their type too. */
  showEmptyFolders: boolean;
  paletteOpen: boolean;
  /** Text the palette opens with (Home's search field). */
  paletteQuery: string;
  /** Filters the palette applies to the items it lists (Home's Type, People and Modified chips). */
  paletteFilters: ItemFilters;
  /** The pane is open as a drawer (phone widths). */
  drawerOpen: boolean;
  /** The keyboard shortcuts show over the view (`?`). */
  shortcutsOpen: boolean;
  /** What full window hid (the pane, the side panel), so leaving it brings those back; null outside full window. */
  fullWindowRestore: { pane: boolean; panel: boolean } | null;

  setPaneCollapsed: (collapsed: boolean) => void;
  togglePane: () => void;
  toggleCompactPane: () => void;
  setCompactPaneOpen: (open: boolean) => void;
  /** Opens the floating pane because the pointer rests on the rail; a no-op when it is already open. */
  openPaneOnHover: () => void;
  /** Closes the floating pane after the pointer left it, when hovering opened it. */
  closePaneOnLeave: () => void;
  setTreeCollapsed: (id: string, collapsed: boolean) => void;
  setShowEmptyFolders: (show: boolean) => void;
  setFolderExpanded: (id: string, expanded: boolean) => void;
  setWikiExpanded: (key: string, expanded: boolean) => void;
  setPaletteOpen: (open: boolean) => void;
  /** Opens the palette with text and filters filled in. */
  openPalette: (query?: string, filters?: ItemFilters) => void;
  setDrawerOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setFullWindowRestore: (restore: { pane: boolean; panel: boolean } | null) => void;
  resetUI: () => void;
}

const initial = { paneCollapsed: false, compactPaneOpen: false, compactPaneHover: false, expandedFolders: [], expandedWiki: [], collapsedTree: [], showEmptyFolders: false, paletteOpen: false, paletteQuery: '', paletteFilters: {}, drawerOpen: false, shortcutsOpen: false, fullWindowRestore: null };

function toggled(list: string[], id: string, on: boolean): string[] {
  const has = list.includes(id);
  if (on === has) return list;
  return on ? [...list, id] : list.filter((x) => x !== id);
}

export const useUIStore = create<UIState>()(
  devtools(
    persist(
      (set) => ({
        ...initial,
        setPaneCollapsed: (paneCollapsed) => set({ paneCollapsed }, false, 'setPaneCollapsed'),
        toggleCompactPane: () => set((s) => ({ compactPaneOpen: !s.compactPaneOpen, compactPaneHover: false }), false, 'toggleCompactPane'),
        setCompactPaneOpen: (compactPaneOpen) => set({ compactPaneOpen, compactPaneHover: false }, false, 'setCompactPaneOpen'),
        openPaneOnHover: () => set((s) => (s.compactPaneOpen ? s : { compactPaneOpen: true, compactPaneHover: true }), false, 'openPaneOnHover'),
        closePaneOnLeave: () => set((s) => (s.compactPaneHover ? { compactPaneOpen: false, compactPaneHover: false } : s), false, 'closePaneOnLeave'),
        setTreeCollapsed: (id, collapsed) => set((s) => ({ collapsedTree: toggled(s.collapsedTree, id, collapsed) }), false, 'setTreeCollapsed'),
        setShowEmptyFolders: (showEmptyFolders) => set({ showEmptyFolders }, false, 'setShowEmptyFolders'),
        togglePane: () => set((s) => ({ paneCollapsed: !s.paneCollapsed }), false, 'togglePane'),
        setFolderExpanded: (id, expanded) => set((s) => ({ expandedFolders: toggled(s.expandedFolders, id, expanded) }), false, 'setFolderExpanded'),
        setWikiExpanded: (key, expanded) => set((s) => ({ expandedWiki: toggled(s.expandedWiki, key, expanded) }), false, 'setWikiExpanded'),
        // Closing forgets what the palette was opened with, so the next ⌘K starts empty.
        setPaletteOpen: (paletteOpen) => set(paletteOpen ? { paletteOpen } : { paletteOpen, paletteQuery: '', paletteFilters: {} }, false, 'setPaletteOpen'),
        openPalette: (paletteQuery = '', paletteFilters = {}) => set({ paletteOpen: true, paletteQuery, paletteFilters }, false, 'openPalette'),
        setDrawerOpen: (drawerOpen) => set({ drawerOpen }, false, 'setDrawerOpen'),
        setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }, false, 'setShortcutsOpen'),
        setFullWindowRestore: (fullWindowRestore) => set({ fullWindowRestore }, false, 'setFullWindowRestore'),
        resetUI: () => set(initial, false, 'resetUI'),
      }),
      {
        name: 'drift-ui',
        version: 1,
        partialize: (s) => ({ paneCollapsed: s.paneCollapsed, fullWindowRestore: s.fullWindowRestore, expandedFolders: s.expandedFolders, expandedWiki: s.expandedWiki, collapsedTree: s.collapsedTree, showEmptyFolders: s.showEmptyFolders }),
      },
    ),
    { name: 'UIStore' },
  ),
);
