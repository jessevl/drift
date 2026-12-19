/**
 * @file reducedMotion.ts
 * @description Whether the person asked for reduced motion, read when it matters (a tick starts, a swipe moves) from one shared media query. A hook per row would cost a long list two `matchMedia` calls per render and two listeners for each row.
 * Used by: useCompletionFlow, useTaskSwipe.
 */
let query: MediaQueryList | null | undefined;

export function prefersReducedMotion(): boolean {
  if (query === undefined) query = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  return query?.matches ?? false;
}
