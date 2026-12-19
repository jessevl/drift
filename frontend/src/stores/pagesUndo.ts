/**
 * @file pagesUndo.ts
 * @description The undo steps of the Pages tree: every move or reorder of pages that offers an Undo toast registers its step here too, so Cmd/Ctrl+Z (outside a text field) undoes the latest one. Same shape as `tasksUndo`, so both can fold into one shared registry later. A step runs once, whether the toast or the shortcut runs it. Scoped to pages on purpose; it is not a global undo.
 * Used by: reorderPages and the move actions (register steps), the Pages pane (the shortcut).
 */
import { useToastStore } from '@frameer/components';

const LIMIT = 30;
const steps: Array<() => void> = [];

/** Registers an undo step. Returns the step to give a toast: it runs once and leaves the stack. */
export function registerPageUndo(undo: () => void): () => void {
  let done = false;
  const step = () => {
    if (done) return;
    done = true;
    const at = steps.indexOf(step);
    if (at >= 0) steps.splice(at, 1);
    // Whoever runs the step (the toast button or Ctrl+Z), the toast that offered it goes at once: it has nothing left to offer.
    const { toasts, removeToast } = useToastStore.getState();
    for (const toast of toasts) if (toast.onUndo === step) removeToast(toast.id);
    undo();
  };
  steps.push(step);
  if (steps.length > LIMIT) steps.shift();
  return step;
}

/** Undoes the latest page move. Returns false when there is nothing to undo. */
export function undoLastPageAction(): boolean {
  const step = steps[steps.length - 1];
  if (!step) return false;
  step();
  return true;
}

export function clearPageUndo(): void {
  steps.length = 0;
}
