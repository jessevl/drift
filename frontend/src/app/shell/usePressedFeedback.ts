/**
 * @file usePressedFeedback.ts
 * @description The phone's first answer to a touch: on `pointerdown` the tappable under the finger gets `data-pressed`, which `styles/mobile.css` draws as a pressed fill. It clears on release, on cancel (the browser takes over for a scroll) and when the page hides. CSS `:active` was not enough: it waits for the browser's tap-down gesture, which lands a frame or more after the touch, and the result of a tap (a sheet, a folder) only follows the click on release, so the first visible answer was the result itself, over the 100 ms bar.
 * Used by: AppShell (phone).
 */
import { useEffect } from 'react';

const TAPPABLE = "button:not(:disabled), a[href], [role='button'], [role='row'], [role^='menuitem'], [role='tab'], [role='option'], summary";

export function usePressedFeedback(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let pressed: Element | null = null;
    const clear = () => {
      pressed?.removeAttribute('data-pressed');
      pressed = null;
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || !(event.target instanceof Element)) return;
      clear();
      const target = event.target.closest(TAPPABLE);
      if (!target || target.closest('[data-no-press]')) return;
      target.setAttribute('data-pressed', '');
      pressed = target;
    };
    document.addEventListener('pointerdown', down, { capture: true, passive: true });
    document.addEventListener('pointerup', clear, { capture: true, passive: true });
    document.addEventListener('pointercancel', clear, { capture: true, passive: true });
    document.addEventListener('visibilitychange', clear);
    return () => {
      clear();
      document.removeEventListener('pointerdown', down, { capture: true });
      document.removeEventListener('pointerup', clear, { capture: true });
      document.removeEventListener('pointercancel', clear, { capture: true });
      document.removeEventListener('visibilitychange', clear);
    };
  }, [active]);
}
