/**
 * @file useBaseRows.ts
 * @description The hook the views read rows through: opens a base (its rows come to the device, or a window of them is fetched) and returns the rows a view shows, in the view's order. For a base that is on the device the filter, sort and search are evaluated in memory; for a larger one the server's windows are used, and `loadMore` fetches the next page as the user scrolls.
 * Used by: the base view, the grid and the other views, the preview.
 */
import { useCallback, useEffect, useMemo } from 'react';
import type { WindowGroup } from '@/api/baseRowsApi';
import type { BaseRow } from '@/items/bases/types';
import type { WindowTreeRow } from './baseRowWindows';
import { useBaseDocStore } from './baseDocStore';
import { evaluateRows, useBaseRowsStore, windowKey, type WindowRequest } from './baseRowsStore';

export interface RowSource {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  /** The rows to show, in order. For a base that is not on the device, the pages loaded so far. */
  rows: BaseRow[];
  /** How many rows match (capped at 100,001); more than `rows.length` while pages are still to come. */
  total: number;
  capped: boolean;
  /** True when every row is on this device and views evaluate locally. */
  complete: boolean;
  /** True when the rows come from this device's cache because the server could not be reached. */
  offline: boolean;
  hasMore: boolean;
  loadMore: () => void;
  /** The line of the view that `rows[0]` is: 0 unless a jump into a large base moved the window. */
  start: number;
  /** Loads the window around a line of the view (a scroll far past the loaded rows). */
  jumpTo: (index: number) => void;
  /** A window grouped by the server (`request.groupBy`): the leaf groups of the whole view, in its order, with their counts; null otherwise. */
  groups: WindowGroup[] | null;
  /** A window the server read in tree order (`request.tree` on a base with sub-rows): each loaded row's depth and whether sub-rows follow it; null otherwise. */
  tree: Readonly<Record<string, WindowTreeRow>> | null;
}

const NONE: BaseRow[] = [];

/**
 * Opens the base for as long as the component is mounted, and returns the rows of `request`. `dropsBehind` says the view
 * draws a window from its `start` (lines before it as placeholders), so a long scroll may drop the rows far behind it.
 */
export function useBaseRows(baseId: string, workspace: string | undefined, rowCount: number, request: WindowRequest, dropsBehind = false): RowSource {
  useEffect(() => {
    if (!workspace) return;
    void useBaseRowsStore.getState().openBase(baseId, workspace, rowCount);
    return () => useBaseRowsStore.getState().closeBase(baseId);
    // The row count only decides how a base is opened; a base that grows while open stays as it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseId, workspace]);

  const open = useBaseRowsStore((s) => s.bases[baseId]);
  const doc = useBaseDocStore((s) => s.docs[baseId]);
  const key = windowKey(request);
  const complete = open?.complete === true;
  const ready = open?.status === 'ready';

  useEffect(() => {
    if (!ready || complete) return;
    void useBaseRowsStore.getState().holdWindow(baseId, request, dropsBehind);
    // Released when the view moves to another request or unmounts, so windows nobody shows do not pile up.
    return () => useBaseRowsStore.getState().releaseWindow(baseId, request, dropsBehind);
    // `key` stands for `request`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseId, ready, complete, key, dropsBehind]);

  const local = useMemo(() => (complete && open && doc ? evaluateRows(open.rows.values(), baseId, request) : NONE), [complete, open, doc, baseId, request]);
  const window = open && !complete ? open.windows[key] : undefined;

  const loadMore = useCallback(() => {
    void useBaseRowsStore.getState().loadMore(baseId, request);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseId, key]);

  const jumpTo = useCallback((index: number) => {
    void useBaseRowsStore.getState().jumpTo(baseId, request, index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseId, key]);

  if (!open) return { status: 'loading', rows: NONE, total: 0, capped: false, complete: false, offline: false, hasMore: false, loadMore, start: 0, jumpTo, groups: null, tree: null };
  if (open.status === 'error') return { status: 'error', error: open.error, rows: NONE, total: 0, capped: false, complete: false, offline: false, hasMore: false, loadMore, start: 0, jumpTo, groups: null, tree: null };
  if (complete) return { status: doc ? 'ready' : 'loading', rows: local, total: local.length, capped: false, complete: true, offline: false, hasMore: false, loadMore, start: 0, jumpTo, groups: null, tree: null };
  if (!window || open.status === 'loading') return { status: 'loading', rows: NONE, total: 0, capped: false, complete: false, offline: false, hasMore: false, loadMore, start: 0, jumpTo, groups: null, tree: null };
  return {
    status: window.status,
    error: window.error,
    rows: window.rows,
    total: window.total,
    capped: window.capped,
    complete: false,
    offline: window.offline,
    hasMore: window.next !== null,
    loadMore,
    start: window.start,
    jumpTo,
    groups: window.groups ?? null,
    tree: window.tree ?? null,
  };
}
