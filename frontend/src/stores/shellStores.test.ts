/**
 * @file shellStores.test.ts
 * @description Tests the shell's stores: UI state (pane, expanded folders, palette), and navigation (side panel), and their storage keys. The navigation blocker is Frameer's (tested there).
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useNavigationStore } from './navigationStore';
import { useUIStore } from './uiStore';

describe('uiStore', () => {
  beforeEach(() => useUIStore.getState().resetUI());

  it('collapses and restores the pane', () => {
    useUIStore.getState().togglePane();
    expect(useUIStore.getState().paneCollapsed).toBe(true);
    useUIStore.getState().setPaneCollapsed(false);
    expect(useUIStore.getState().paneCollapsed).toBe(false);
  });

  it('opens and closes folders and wiki nodes without duplicates', () => {
    const ui = useUIStore.getState();
    ui.setFolderExpanded('a', true);
    ui.setFolderExpanded('a', true);
    ui.setFolderExpanded('b', true);
    ui.setFolderExpanded('a', false);
    ui.setFolderExpanded('zzz', false);
    expect(useUIStore.getState().expandedFolders).toEqual(['b']);
    ui.setWikiExpanded('n1', true);
    expect(useUIStore.getState().expandedWiki).toEqual(['n1']);
  });

  it('remembers the pane, what full window hid and expansion, but not the palette or the drawer', () => {
    useUIStore.getState().setPaneCollapsed(true);
    useUIStore.getState().setFolderExpanded('a', true);
    useUIStore.getState().setPaletteOpen(true);
    useUIStore.getState().setDrawerOpen(true);
    const stored = JSON.parse(localStorage.getItem('drift-ui') ?? '{}') as { state: Record<string, unknown> };
    expect(stored.state).toEqual({ paneCollapsed: true, fullWindowRestore: null, expandedFolders: ['a'], expandedWiki: [], collapsedTree: [], showEmptyFolders: false });
  });

  it('opens the floating pane on hover and closes it again only when hover opened it', () => {
    const ui = useUIStore.getState();
    ui.openPaneOnHover();
    expect(useUIStore.getState()).toMatchObject({ compactPaneOpen: true, compactPaneHover: true });
    ui.closePaneOnLeave();
    expect(useUIStore.getState().compactPaneOpen).toBe(false);
    // Pinned by the shortcut: leaving does not close it.
    ui.toggleCompactPane();
    ui.closePaneOnLeave();
    expect(useUIStore.getState()).toMatchObject({ compactPaneOpen: true, compactPaneHover: false });
  });

  it('remembers the folders closed in the type trees', () => {
    const ui = useUIStore.getState();
    ui.setTreeCollapsed('f', true);
    ui.setTreeCollapsed('f', true);
    expect(useUIStore.getState().collapsedTree).toEqual(['f']);
    ui.setTreeCollapsed('f', false);
    expect(useUIStore.getState().collapsedTree).toEqual([]);
  });
});

describe('navigationStore', () => {
  it('opens, toggles and remembers the side panel', () => {
    const nav = useNavigationStore.getState();
    nav.setSidePanelOpen(true);
    nav.toggleSidePanel();
    expect(useNavigationStore.getState()).toMatchObject({ sidePanelOpen: false });
    expect(JSON.parse(localStorage.getItem('drift-navigation') ?? '{}').state.sidePanelOpen).toBe(false);
  });
});
