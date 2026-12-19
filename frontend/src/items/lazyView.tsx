/**
 * @file lazyView.tsx
 * @description A lazy view that can be warmed up. React holds a Suspense fallback on screen for at least 300 ms before it reveals the content, so even a cached chunk made opening a list or a page wait 300 ms behind "Opening…". `preload` loads the module in advance (at idle); once it is in, the view renders at once with no Suspense step in between. Before that it behaves as `lazy`.
 * Used by: the item type registry (the full views), the idle preload in the route views.
 */
import { createElement, lazy, type ComponentType, type LazyExoticComponent } from 'react';

export type LazyView<P> = LazyExoticComponent<ComponentType<P>> & { preload: () => Promise<void> };

export function lazyView<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): LazyView<P> {
  const Lazy = lazy(load);
  let ready: ComponentType<P> | null = null;
  const preload = () =>
    load().then(
      (module) => {
        ready = module.default;
      },
      () => undefined,
    );
  // A function component with lazy's shape: before the module is in it hands over to `lazy` (and so to Suspense).
  const View = ((props: P) => (ready ? createElement(ready, props) : createElement(Lazy, props))) as unknown as LazyView<P>;
  View.preload = preload;
  return View;
}
