/**
 * @file useSearch.ts
 * @description The server half of search-as-you-type: asks `/api/search` 120 ms after the last keystroke, drops answers that arrive late, and reports whether an answer for the current text is still on its way. The device's own results (synced items) are `localItemEntries` in paletteEntries.
 * Ported from planneer@a73f6b2:frontend/src/hooks/useSearch.ts and useLocalSearch.ts
 *
 * Used by: the command palette, the search results page.
 */
import { useEffect, useState } from 'react';
import { searchWorkspace, type RowHit, type SearchHit, type SearchRequest, type TaskHit } from '@/api/searchApi';

/** The pause after the last keystroke before the server is asked. */
export const SEARCH_DEBOUNCE_MS = 120;

interface Found {
  key: string;
  items: SearchHit[];
  tasks: TaskHit[];
  rows: RowHit[];
  failed: boolean;
}

export interface ServerSearch {
  items: SearchHit[];
  tasks: TaskHit[];
  /** Records of bases, when the request includes `rows`. */
  rows: RowHit[];
  /** True until the answer for the current query arrives. */
  loading: boolean;
  failed: boolean;
}

const EMPTY: ServerSearch = { items: [], tasks: [], rows: [], loading: false, failed: false };

/** Searches the workspace on the server. `request` should be stable between renders (memoize it) or the search restarts every time. */
export function useServerSearch(workspace: string | null, query: string, request: Omit<SearchRequest, 'signal'>, enabled = true): ServerSearch {
  const [found, setFound] = useState<Found | null>(null);
  const text = query.trim();
  const key = JSON.stringify([workspace, text, request]);
  // An empty text is a filters-only search: the server lists what the chips match.
  const active = enabled && workspace !== null;

  useEffect(() => {
    if (!active || workspace === null) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      searchWorkspace(workspace, text, { ...request, signal: abort.signal }).then(
        (result) => !abort.signal.aborted && setFound({ key, items: result.items, tasks: result.tasks, rows: result.rows, failed: false }),
        () => !abort.signal.aborted && setFound({ key, items: [], tasks: [], rows: [], failed: true }),
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
    // `key` carries every input, including the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);

  if (!active) return EMPTY;
  if (found?.key !== key) return { items: [], tasks: [], rows: [], loading: true, failed: false };
  return { items: found.items, tasks: found.tasks, rows: found.rows, loading: false, failed: found.failed };
}
