/**
 * @file DropHint.tsx
 * @description The pill that says what dropping would do ("Move 3 items to Kitchen", "Copy 1 item to Photos", or why a drop is refused), and the guard rails of a drag: files dragged in from outside the browser are handed to the uploads, a drop outside any target never navigates the page away, and a drag whose source vanished (hovering opened another folder) still ends.
 * Based on planneer@a73f6b2:frontend/src/hooks/dragUtils.ts
 *
 * Rendered once, by the item overlay host.
 * Used by: ItemOverlays.
 */
import { useEffect } from 'react';
import { dropExternalFiles } from '@/lib/externalDrop';
import { useDragStore, selectIsDragging } from '@/stores/dragStore';
import { useSmartDropStore } from '@/stores/smartDropStore';
import { isFileDrag, usePreventSelectionDuringDrag } from './dragUtils';
import { dropHintText, referenceHintText } from './dropRules';

/** A drag with no event for this long is over (its source was removed, so no `dragend` came). */
const STALE_MS = 2000;

export function DropHint() {
  const items = useDragStore((s) => s.items);
  const copy = useDragStore((s) => s.copy);
  const target = useDragStore((s) => s.target);
  const external = useDragStore((s) => s.external);
  const dragging = useDragStore(selectIsDragging);
  const smartKey = useSmartDropStore((s) => s.key);
  const smartSentence = useSmartDropStore((s) => s.sentence);
  const smartRefused = useSmartDropStore((s) => s.refused);
  usePreventSelectionDuringDrag(dragging);

  useEffect(() => {
    let lastEvent = Date.now();
    const onDragOver = (event: DragEvent) => {
      lastEvent = Date.now();
      // Outside a drop target a file drop would open the file in the tab; the stage takes it as an upload instead.
      if (isFileDrag(event)) {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        useDragStore.getState().setExternal(true);
      }
    };
    const end = () => useDragStore.getState().end();
    const onDrop = (event: DragEvent) => {
      // Drop targets stop the event, so a drop that reaches the window is "somewhere in the app".
      if (isFileDrag(event) && event.dataTransfer) {
        event.preventDefault();
        dropExternalFiles(event.dataTransfer, null);
      }
      end();
    };
    const timer = setInterval(() => {
      const store = useDragStore.getState();
      if ((store.items.length > 0 || store.external) && Date.now() - lastEvent > STALE_MS) end();
    }, 500);
    // Leaving the window ends an outside drag (no `dragend` comes for those).
    const onDragLeave = (event: DragEvent) => {
      if (!event.relatedTarget) useDragStore.getState().setExternal(false);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', end);
    return () => {
      clearInterval(timer);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', end);
    };
  }, []);

  let text: string | null = null;
  let refused = false;
  if (external && items.length === 0) {
    // Over empty space the stage's drop overlay says where the files go; over a folder this names it.
    text = target?.upload ? `Upload to ${target.name}` : null;
  } else if (items.length > 0 && target) {
    text = target.hint && !target.refusal ? target.hint : target.reference ? referenceHintText(items.length, target.name, target.refusal) : dropHintText(items.length, target.name, copy, target.refusal);
    refused = target.refusal !== null;
  }
  // Over a smart folder the server says what the drop would set.
  if (smartKey) {
    text = smartSentence;
    refused = smartRefused;
  }
  if (!text) return null;

  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[320] flex justify-center">
      <span
        data-testid="drop-hint"
        className={`rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-4 py-2 text-sm font-medium shadow-[var(--shadow-float)] ${refused ? 'text-[var(--ink-2)]' : 'text-[var(--ink)]'}`}
      >
        {text}
      </span>
    </div>
  );
}
