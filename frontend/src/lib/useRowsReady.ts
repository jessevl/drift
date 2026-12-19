/**
 * @file useRowsReady.ts
 * @description Whether a task view may draw its rows yet: false in the render that opens the view (or switches it to another `key`), true in a background render React does right after. The press that opens a view then paints its heading and frame in the next frame, and the rows follow in a render React splits into small slices, so neither waits on a long task.
 * Used by: the task collection (Inbox, Upcoming, All tasks, a list), Today's agenda and the Tasks pane's folder tree.
 */
import { useDeferredValue } from 'react';

/** Not ready in the first render for `key`; React renders again with ready in the background. */
export function useRowsReady(key: string): boolean {
  return useDeferredValue(key, '') === key;
}
