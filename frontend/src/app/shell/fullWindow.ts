/**
 * @file fullWindow.ts
 * @description Full window: the stage takes the card, with the section pane and the side panel both hidden and the rail kept. It is not a mode of its own but the two being hidden (the pane collapsed, the panel closed), so it is kept per device with them, and reopening either one leaves it. Entering remembers which of the two showed; leaving brings those back (both when neither did).
 * Ctrl/Cmd+Shift+\ toggles it everywhere (the pane alone is Ctrl/Cmd+\); no editor binds that chord, and the office editor lets it through.
 * Used by: the app shell (the shortcut) and the docked bar (the button on an open item).
 */
import { useEffect } from 'react';
import { useNavigationStore } from '@/stores/navigationStore';
import { useUIStore } from '@/stores/uiStore';

/** Full window is the pane collapsed and the side panel closed. */
export function isFullWindow(paneCollapsed: boolean, sidePanelOpen: boolean): boolean {
  return paneCollapsed && !sidePanelOpen;
}

export function useFullWindow(): boolean {
  const paneCollapsed = useUIStore((s) => s.paneCollapsed);
  const sidePanelOpen = useNavigationStore((s) => s.sidePanelOpen);
  return isFullWindow(paneCollapsed, sidePanelOpen);
}

export function toggleFullWindow(): void {
  const ui = useUIStore.getState();
  const nav = useNavigationStore.getState();
  if (isFullWindow(ui.paneCollapsed, nav.sidePanelOpen)) {
    const kept = ui.fullWindowRestore;
    // Leaving must show something: when neither showed before (or nothing was kept), both come back.
    const back = kept && (kept.pane || kept.panel) ? kept : { pane: true, panel: true };
    ui.setFullWindowRestore(null);
    if (back.pane) ui.setPaneCollapsed(false);
    if (back.panel) nav.setSidePanelOpen(true);
    return;
  }
  ui.setFullWindowRestore({ pane: !ui.paneCollapsed, panel: nav.sidePanelOpen });
  ui.setPaneCollapsed(true);
  ui.setCompactPaneOpen(false);
  if (nav.sidePanelOpen) nav.setSidePanelOpen(false);
}

/** Whether a key press is the full-window chord, Ctrl/Cmd+Shift+\ (the key reads "|" with Shift on most layouts). */
export function isFullWindowChord(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'key' | 'code'>): boolean {
  return (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && (event.code === 'Backslash' || event.key === '|' || event.key === '\\');
}

/** Ctrl/Cmd+Shift+\ toggles full window from anywhere on a desktop. */
export function useFullWindowShortcut(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isFullWindowChord(event)) return;
      event.preventDefault();
      toggleFullWindow();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}
