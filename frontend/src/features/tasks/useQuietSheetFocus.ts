/**
 * @file useQuietSheetFocus.ts
 * @description Keeps the phone sheet from opening on a focus ring. The sheet (Frameer's `MobileSheet`) puts focus on its first control, the close button, when it opens, which draws the coral ring on it although nobody used a keyboard. On a touch screen the task panel lets go of that focus again right after the sheet takes it; with a keyboard (a fine pointer) nothing changes, so Tab and screen readers still start in the dialog.
 * Used by: the task detail pane.
 */
import { useEffect } from 'react';

const SHEET_CLOSE = '[role="dialog"] button[aria-label="Close"]';
/** How long after the panel appears the sheet may still be taking its focus. */
const WATCH_MS = 600;

export function useQuietSheetFocus(): void {
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    const letGo = (target: EventTarget | null) => {
      if (target instanceof HTMLElement && target.matches(SHEET_CLOSE)) target.blur();
    };
    letGo(document.activeElement);
    const onFocusIn = (event: FocusEvent) => letGo(event.target);
    document.addEventListener('focusin', onFocusIn);
    const timer = window.setTimeout(() => document.removeEventListener('focusin', onFocusIn), WATCH_MS);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);
}
