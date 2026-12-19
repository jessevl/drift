/**
 * @file useFieldIntoView.ts
 * @description Keeps a text field the phone user just focused in the clear band of the stage: below the floating header and above the tab bar and the on-screen keyboard. A list row's inline rename near the foot of a list opened under the tab bar, and the browser only scrolls a field into the visual viewport, which knows nothing about our floating chrome. It runs on focus and again while the keyboard slides in (visualViewport resize).
 * Used by: AppShell (phone).
 */
import { useEffect } from 'react';

const FIELD = "input:not([type='checkbox']):not([type='radio']):not([type='range']):not([type='file']), textarea";
const MARGIN = 8;

/** The nearest ancestor that scrolls vertically. */
function scroller(from: Element): HTMLElement | null {
  for (let node = from.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/** Scrolls `field` so it sits inside the band between the chrome at the top and the tab bar or keyboard at the foot. */
export function revealField(field: Element, main: HTMLElement): void {
  const box = scroller(field);
  if (!box) return;
  const viewport = window.visualViewport;
  const chromeBottom = main.getBoundingClientRect().top + (Number.parseFloat(main.style.getPropertyValue('--stage-pin')) || 0);
  const tabs = document.querySelector('.fr-tabs')?.getBoundingClientRect();
  const keyboardTop = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  // The tab bar rides above the keyboard when it is up, so the lower of the two edges is the one that hides content.
  const floor = Math.min(keyboardTop, tabs && tabs.top > chromeBottom ? tabs.top : keyboardTop) - MARGIN;
  const rect = field.getBoundingClientRect();
  if (rect.bottom > floor) box.scrollBy({ top: rect.bottom - floor });
  else if (rect.top < chromeBottom + MARGIN) box.scrollBy({ top: rect.top - chromeBottom - MARGIN });
}

export function useFieldIntoView(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const run = () => {
      frame = 0;
      const field = document.activeElement;
      const main = document.getElementById('main');
      if (field instanceof Element && main?.contains(field) && field.matches(FIELD)) revealField(field, main);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    document.addEventListener('focusin', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener('focusin', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
    };
  }, [active]);
}
