/**
 * @file toastUndo.ts
 * @description The toast-undo registry: an action that can be taken back shows its toast through `addUndoToast`, and ⌘Z / Ctrl+Z (`useUndoShortcut`) runs the newest toast that is still showing. Only Drive and Photos actions register here for now; Tasks and Pages toasts keep their own undo.
 * Used by: items/actions/operations.ts, the burst bar, duplicates, albums; AppShell (the shortcut).
 *
 * The toast store is the truth for "still showing": a toast that timed out or was dismissed is gone from it, so its undo
 * can no longer run by keyboard either. The other way round holds too: once an undo ran (its button, ⌘Z, or any other
 * caller) the entry is consumed and its toast goes, so no live Undo button is left for something already taken back.
 */
import { useEffect } from 'react';
import { useToastStore } from '@frameer/components';

const undos = new Map<string, () => void>();

interface UndoToast {
  message: string;
  undo: () => void;
  duration?: number;
}

/** Shows a success toast with Undo and makes ⌘Z run the same undo while the toast shows. */
export function addUndoToast({ message, undo, duration = 8000 }: UndoToast): string {
  let id = '';
  const run = () => {
    if (!undos.delete(id)) return;
    useToastStore.getState().removeToast(id);
    undo();
  };
  id = useToastStore.getState().addToast({ type: 'success', message, onUndo: run, duration });
  undos.set(id, run);
  return id;
}

/** Runs the newest registered undo whose toast still shows. Resolves false when there is none. */
export function undoLatest(): boolean {
  const { toasts, removeToast } = useToastStore.getState();
  for (let i = toasts.length - 1; i >= 0; i--) {
    const toast = toasts[i];
    const run = toast ? undos.get(toast.id) : undefined;
    if (toast && run) {
      removeToast(toast.id);
      run();
      return true;
    }
  }
  undos.clear();
  return false;
}

/** Where ⌘Z must stay the editor's own: text fields, rich text, code and the whiteboard canvas. */
const OWN_UNDO = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], .excalidraw, .cm-editor, .ProseMirror';

/** Whether a key event comes from somewhere with an undo of its own. */
export function hasOwnUndo(target: EventTarget | null): boolean {
  return target instanceof Element && (target.closest(OWN_UNDO) !== null || (target as HTMLElement).isContentEditable === true);
}

/** ⌘Z / Ctrl+Z undoes the latest Drive or Photos toast action, unless focus is in an editable or the whiteboard. */
export function useUndoShortcut(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'z') return;
      if (event.defaultPrevented || hasOwnUndo(event.target) || hasOwnUndo(document.activeElement)) return;
      if (undoLatest()) event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
