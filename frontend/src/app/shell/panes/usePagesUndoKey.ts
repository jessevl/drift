/**
 * @file usePagesUndoKey.ts
 * @description Cmd/Ctrl+Z undoes the last move or reorder of pages in the tree, anywhere but in a text field, the editor or an open menu or dialog (the same rule as Tasks' undo key).
 * Used by: PagesPane.
 */
import { useEffect } from 'react';
import { undoLastPageAction } from '@/stores/pagesUndo';

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

export function usePagesUndoKey(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'z' || event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey) || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest(EDITABLE)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return;
      if (undoLastPageAction()) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
