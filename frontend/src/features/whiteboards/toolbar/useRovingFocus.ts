/**
 * @file useRovingFocus.ts
 * @description One tab stop for the whole toolbar: only one button is in the tab order, Left and Right (Up and Down in a vertical bar) move between buttons, Home and End jump to the first and last, and the button last used stays the stop. Works on the DOM (every control carries `data-toolbar-item`), so groups can come and go without bookkeeping.
 * Used by: WhiteboardToolbar.
 */
import { useCallback, useEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from 'react';

const ITEM = '[data-toolbar-item]';

function itemsOf(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(ITEM)).filter((item) => !item.hasAttribute('disabled'));
}

/** Makes `current` the only item in the tab order. */
function markCurrent(items: readonly HTMLElement[], current: HTMLElement | undefined): void {
  for (const item of items) item.tabIndex = item === current ? 0 : -1;
}

/** `vertical` bars (the tool dock) move with Up and Down instead of Left and Right. */
export function useRovingFocus<T extends HTMLElement>(ref: RefObject<T | null>, onEscape?: () => void, orientation: 'horizontal' | 'vertical' = 'horizontal') {
  const currentLabel = useRef<string | null>(null);

  // After every render: buttons may have appeared or gone, so the stop is found again by its label.
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const items = itemsOf(root);
    markCurrent(items, items.find((item) => item.getAttribute('aria-label') === currentLabel.current) ?? items[0]);
  });

  const onFocus = useCallback((event: FocusEvent<T>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches(ITEM)) return;
    currentLabel.current = target.getAttribute('aria-label');
    const root = ref.current;
    if (root) markCurrent(itemsOf(root), target);
  }, [ref]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<T>) => {
      if (event.key === 'Escape') {
        onEscape?.();
        return;
      }
      const root = ref.current;
      if (!root) return;
      const items = itemsOf(root);
      const index = items.findIndex((item) => item === document.activeElement);
      if (index < 0) return;
      let next: number | null = null;
      const forward = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight';
      const backward = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
      if (event.key === forward) next = (index + 1) % items.length;
      else if (event.key === backward) next = (index - 1 + items.length) % items.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = items.length - 1;
      if (next === null) return;
      event.preventDefault();
      items[next]?.focus();
    },
    [onEscape, orientation, ref],
  );

  return { onFocus, onKeyDown };
}
