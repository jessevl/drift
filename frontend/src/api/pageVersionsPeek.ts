/**
 * @file pageVersionsPeek.ts
 * @description A page's history list fetched ahead of the Versions panel (on idle, once the page has shown), kept for a few seconds so the panel opens with its list instead of a spinner and refreshes behind it.
 * Used by: PageView (prefetch), usePageVersions (peek).
 */
import { isLocalOnly } from '@/lib/serverKnown';
import { listPageVersions, type PageVersionPage } from './pageVersionsApi';

/** How long a fetched first page of the history counts as fresh for the Versions panel's first paint. */
const PEEK_MS = 15_000;
const fetching = new Set<string>();
const peeked = new Map<string, { at: number; page: PageVersionPage }>();

/** Fetches the first page of a page's history ahead of the Versions panel, so it opens with its list instead of a spinner. */
export function prefetchPageVersions(itemId: string): void {
  if (isLocalOnly(itemId)) return;
  const known = peeked.get(itemId);
  if ((known && Date.now() - known.at < PEEK_MS) || fetching.has(itemId)) return;
  fetching.add(itemId);
  void listPageVersions(itemId)
    .then((page) => peeked.set(itemId, { at: Date.now(), page }))
    .catch(() => undefined)
    .finally(() => fetching.delete(itemId));
}

/** The prefetched first page, when it is still fresh (the panel shows it at once and refreshes behind it). */
export function peekPageVersions(itemId: string): PageVersionPage | null {
  const known = peeked.get(itemId);
  return known && Date.now() - known.at < PEEK_MS ? known.page : null;
}
