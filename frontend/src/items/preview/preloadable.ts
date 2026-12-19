/**
 * @file preloadable.ts
 * @description A lazy component that can be fetched ahead and then renders without suspending. `React.lazy` that was never rendered still suspends on its first render even when the chunk is in the cache, and the retry that follows runs at a low priority behind any render in progress (a route change), which held Quick Look's first frame back by 300 ms. Here, once `preload()` has finished, the loaded component is rendered directly. A preload whose download fails never rejects (the callers warm up on idle and do not wait for it).
 * Used by: the preview registry (viewers), QuickLookHost.
 */
import { createElement, lazy, type ComponentType } from 'react';

export type Preloadable<P extends object> = ComponentType<P> & { preload: () => Promise<void> };

export function preloadable<P extends object>(load: () => Promise<ComponentType<P>>): Preloadable<P> {
  let loaded: ComponentType<P> | null = null;
  const Lazy = lazy(() =>
    load().then((component) => {
      loaded = component;
      return { default: component };
    }),
  );
  const Component = (props: P) => (loaded ? createElement(loaded, props) : createElement(Lazy as ComponentType<P>, props));
  // A failed download (offline before the service worker has the chunk) settles quietly: nothing is kept, so the next
  // preload or the first render tries again, and the render shows the failure where it happens.
  Component.preload = () =>
    load().then(
      (component) => {
        loaded = component;
      },
      () => undefined,
    );
  return Component;
}
