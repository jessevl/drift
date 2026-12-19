/**
 * @file useKeyToFocus.ts
 * @description A single-key shortcut that focuses an element: press the key anywhere on the page that is not a text field, a dialog or a menu, and the element takes focus.
 * Based on planneer@a73f6b2:frontend/src/components/layout/FloatingActionBar.tsx (the "n" shortcut)
 *
 * Used by: the quick-add field (N).
 */
import { useEffect, type RefObject } from 'react';

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export function useKeyToFocus(key: string, ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== key || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (isTyping(event.target) || document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return;
      event.preventDefault();
      ref.current?.focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [key, ref]);
}
