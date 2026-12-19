/**
 * @file edgeRequest.ts
 * @description Ctrl+End / Ctrl+Home (Cmd+Down / Cmd+Up) pressed in the Pages tree, where opening a page with a click leaves the focus: the open page takes the key, and the caret goes to its end or start. The page may not be drawn yet (it opens a moment after the click), so the key is kept here as a request until the page's editor takes it, and the letters typed meanwhile are kept with it, to be typed at the caret once it is there.
 * Used by: usePageEdgeKeys (the Pages pane, which asks), useEdgeKeys (the editor, which takes the request).
 */

/** How long a request waits for its page to open. */
const REQUEST_MS = 3000;

interface EdgeRequest {
  itemId: string;
  edge: 'start' | 'end';
  at: number;
  /** Letters typed after the key, before the caret was in the page. */
  typed: string;
}

let pending: EdgeRequest | null = null;
const listeners = new Set<(itemId: string) => void>();

/** Asks the editor of the item to put the caret at its end or start; an editor that is open takes it at once. */
export function requestEdge(itemId: string, edge: 'start' | 'end'): void {
  pending = { itemId, edge, at: Date.now(), typed: '' };
  for (const listener of listeners) listener(itemId);
}

/** Whether a request is waiting for its page (the letters typed now belong to it). */
export function edgeRequestWaiting(): boolean {
  return pending !== null && Date.now() - pending.at < REQUEST_MS;
}

/** Keeps a letter typed while the request waits. */
export function keepTyped(key: string): void {
  if (pending) pending.typed += key;
}

/** Takes the item's request, if one is waiting: the edge and the letters typed since. */
export function takeEdgeRequest(itemId: string): { edge: 'start' | 'end'; typed: string } | null {
  if (!pending || pending.itemId !== itemId || !edgeRequestWaiting()) return null;
  const { edge, typed } = pending;
  pending = null;
  return { edge, typed };
}

/** Calls `listener` with the item of each new request; returns the unsubscribe. */
export function onEdgeRequest(listener: (itemId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
