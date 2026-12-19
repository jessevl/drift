/**
 * @file preloadableLazy.ts
 * @description A lazy component whose code can be fetched ahead (`preload`), and which then renders in the same commit
 * as the navigation that shows it. `React.lazy` always suspends on its first render, even when the chunk is already in
 * the browser, and React 19 holds a revealed Suspense fallback for 300 ms: an album opened from a warm chunk would still
 * show "Opening…" for that long. Once loaded this renders the component itself; before, it is the
 * plain `lazy` component, so a cold open suspends.
 * Used by: the type registry (the album view).
 */
import { createElement, lazy, type ComponentType, type ReactElement } from 'react';

export interface PreloadableComponent<P extends object> {
  (props: P): ReactElement;
  /** Fetches the component's code; resolves when it can render without suspending. */
  preload: () => Promise<void>;
}

export function preloadableLazy<P extends object>(load: () => Promise<ComponentType<P>>): PreloadableComponent<P> {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const start = (): Promise<ComponentType<P>> => {
    pending ??= load().then(
      (component) => (loaded = component),
      (error: unknown) => {
        // A failed chunk (offline) is asked for again next time.
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  const Lazy = lazy(() => start().then((component) => ({ default: component })));
  const View = (props: P): ReactElement => createElement(loaded ?? Lazy, props);
  View.preload = () => start().then(() => undefined);
  return View;
}
