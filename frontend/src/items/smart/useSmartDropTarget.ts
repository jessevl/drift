/**
 * @file useSmartDropTarget.ts
 * @description Makes a smart folder row accept a drop of items. While a drag hovers, the server says what the drop would set ("It's tagged tax, so it matches. Its location doesn't change."); on drop the settable rules of the folder's top-level "all" group are applied, and a drop with nothing to set is refused with that reason. Nothing is ever moved.
 * Used by: the smart folder rows of Drive's listings (useItemInteractions).
 */
import { toastError, toastSuccess } from '@frameer/components';
import type { DragEvent } from 'react';
import { previewSmartDrop, type DropPreview, type SmartQuestion } from '@/api/smartApi';
import { useDragStore } from '@/stores/dragStore';
import { useSmartDropStore } from '@/stores/smartDropStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { applySmartDrop } from './applySmartDrop';

export interface SmartDropSpec {
  /** The smart folder's id or built-in key. */
  key: string;
  name: string;
  question: SmartQuestion;
}

const previews = new Map<string, Promise<DropPreview>>();

function previewFor(spec: SmartDropSpec, ids: string[]): Promise<DropPreview> {
  const workspace = useWorkspaceStore.getState().currentWorkspaceId ?? '';
  const signature = `${spec.key}|${ids.join(',')}`;
  let pending = previews.get(signature);
  if (!pending) {
    pending = previewSmartDrop(workspace, spec.question, ids);
    previews.set(signature, pending);
    if (previews.size > 20) previews.delete(previews.keys().next().value ?? '');
  }
  return pending;
}

/** Handlers for the row, or null when the row takes no drops. */
export function useSmartDropTarget(spec: SmartDropSpec | null) {
  const hovered = useSmartDropStore((s) => spec !== null && s.key === spec.key);
  const refused = useSmartDropStore((s) => spec !== null && s.key === spec.key && s.refused);

  const over = (event: DragEvent) => {
    if (!spec) return;
    const all = useDragStore.getState().items.map((i) => i.id);
    if (all.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    // The drag source allows "copyMove"; anything else would cancel the drop.
    event.dataTransfer.dropEffect = 'move';
    if (useSmartDropStore.getState().key === spec.key) return;
    useSmartDropStore.getState().show(spec.key, 'Checking what this would set…', false);
    previewFor(spec, all)
      .then((preview) => {
        if (useSmartDropStore.getState().key === spec.key) useSmartDropStore.getState().show(spec.key, preview.sentence, preview.refused);
      })
      .catch(() => useSmartDropStore.getState().clear());
  };

  const leave = (event: DragEvent) => {
    if (event.relatedTarget instanceof Node && event.currentTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    if (spec && useSmartDropStore.getState().key === spec.key) useSmartDropStore.getState().clear();
  };

  const drop = (event: DragEvent) => {
    if (!spec) return;
    const dragged = useDragStore.getState().items;
    if (dragged.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    useSmartDropStore.getState().clear();
    useDragStore.getState().end();
    previewFor(spec, dragged.map((i) => i.id))
      .then(async (preview) => {
        if (preview.refused) {
          toastError(preview.sentence);
          return;
        }
        const { count, undo } = await applySmartDrop(preview.actions, { items: dragged });
        if (count > 0) toastSuccess(`${count === 1 ? '1 thing' : `${count} things`} now match${count === 1 ? 'es' : ''} ${spec.name}`, () => void undo());
      })
      .catch(() => toastError('Could not apply the drop'));
  };

  return spec ? { handlers: { onDragEnter: over, onDragOver: over, onDragLeave: leave, onDrop: drop }, hovered, refused } : null;
}
