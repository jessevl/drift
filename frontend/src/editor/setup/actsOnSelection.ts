/**
 * @file actsOnSelection.ts
 * @description Which keys act on the selection, so Slate's copy of it has to be brought up to the browser's caret before they run:
 * slate-react copies the browser's selection on a throttle (up to 100 ms), and Home, ArrowRight x5, Enter typed fast split
 * "HelloWorld" at its start.
 * Used by: page-editor/ui/PageChrome.
 */
const ACTING_KEYS = new Set(['Enter', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab']);

/** Whether this key is decided from Slate's selection, so the selection must be current when it goes down. */
export function actsOnSelection(event: { key: string; isComposing?: boolean }): boolean {
  return !event.isComposing && ACTING_KEYS.has(event.key);
}
