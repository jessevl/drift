/**
 * @file useShortcutsKey.ts
 * @description The `?` key shows the keyboard shortcuts over the current view (a dialog on the desktop, a sheet on a phone) from anywhere, unless the person is typing or a dialog or menu is open. The view stays where it was; the sheet links to Settings, Keyboard shortcuts.
 * Used by: the app shell.
 */
import { useEffect } from 'react';
import { useUIStore } from '@/stores/uiStore';

export function useShortcutsKey(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '?' || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return;
      event.preventDefault();
      useUIStore.getState().setShortcutsOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
