/**
 * @file edgeKey.ts
 * @description Which key jumps to the start or the end of a page.
 * Used by: setup/useClickBelow, page-editor's text chrome, the shell's Pages pane (usePageEdgeKeys).
 */
import type { KeyboardEvent } from 'react';

/** Which edge of the page a key goes to without selecting: Ctrl+Home / Ctrl+End, or Cmd+Up / Cmd+Down on a Mac. */
export function edgeKey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): 'start' | 'end' | null {
  if (event.shiftKey || event.altKey) return null;
  if ((event.ctrlKey && event.key === 'End') || (event.metaKey && event.key === 'ArrowDown')) return 'end';
  return (event.ctrlKey && event.key === 'Home') || (event.metaKey && event.key === 'ArrowUp') ? 'start' : null;
}
