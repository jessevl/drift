/**
 * @file mergeRemote.ts
 * @description Merges the elements another device changed into the canvas. Per element the higher `version` wins and on a tie the lower `versionNonce` (equal on both keeps the local copy), except for the element the user is editing right now (text being typed, a shape being resized or drawn), which always keeps the local copy. Elements only one side has are kept. The result is in z-order (fractional `index`, then id). The same rule the server applies to element patches and Excalidraw's own `reconcileElements`, written without the Excalidraw runtime so it can be unit-tested under jsdom.
 * Based on docs/api/patch-realtime.md (whiteboard merge)
 *
 * Excalidraw repairs duplicate or out-of-order indices itself when the merged list goes through `updateScene`, so this module only orders.
 * Used by: the whiteboard canvas.
 */
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { AppState } from '@excalidraw/excalidraw/types';

/** The parts of the app state that name an element the user is working on. */
export type EditingState = Pick<AppState, 'editingTextElement' | 'resizingElement' | 'newElement'>;

/** Whether the local copy beats the remote one: it is being edited, it is newer, or it wins the tie on the lower nonce. */
function keepsLocal(local: OrderedExcalidrawElement, remote: OrderedExcalidrawElement, editing: EditingState): boolean {
  if (local.id === editing.editingTextElement?.id || local.id === editing.resizingElement?.id || local.id === editing.newElement?.id) return true;
  if (local.version !== remote.version) return local.version > remote.version;
  return local.versionNonce <= remote.versionNonce;
}

const byIndexThenId = (a: OrderedExcalidrawElement, b: OrderedExcalidrawElement): number => {
  if (a.index !== b.index) return (a.index ?? '') < (b.index ?? '') ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

export function mergeRemote(local: readonly OrderedExcalidrawElement[], remote: readonly OrderedExcalidrawElement[], editing: EditingState): OrderedExcalidrawElement[] {
  const localById = new Map(local.map((element) => [element.id, element]));
  const merged = new Map<string, OrderedExcalidrawElement>();
  for (const incoming of remote) {
    if (merged.has(incoming.id)) continue;
    const own = localById.get(incoming.id);
    merged.set(incoming.id, own && keepsLocal(own, incoming, editing) ? own : incoming);
  }
  for (const own of local) if (!merged.has(own.id)) merged.set(own.id, own);
  return [...merged.values()].sort(byIndexThenId);
}
