/**
 * @file useIsDarkMode.ts
 * @description Whether the app is showing its dark theme right now.
 * Copied from planneer@a73f6b2:frontend/src/hooks/useIsDarkMode.ts
 *
 * The theme is applied to <html> as the `dark` class, so that is the source here
 * and the answer is right for explicit and system-following preferences alike.
 * Used by: components that pick colors per theme (editor, whiteboard).
 */
import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

const isDark = () => document.documentElement.classList.contains('dark');

export function useIsDarkMode(): boolean {
  return useSyncExternalStore(subscribe, isDark, () => false);
}
