/**
 * @file useLinkedListing.ts
 * @description Pages of one directory of a linked folder, read live from the server's disk: the first page when the directory or sort changes, more on request. Also the name search over the folder's background index.
 * Used by: the linked-folder view.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchLinkedPage, openLinked, searchLinked, type LinkedEntry, type LinkedSort } from '@/api/linkedApi';

export const PAGE_SIZE = 100;

export interface Listing {
  entries: LinkedEntry[];
  total: number;
  status: 'loading' | 'ready' | 'error';
  loadingMore: boolean;
  hasMore: boolean;
  loadMore: () => void;
}

export function useLinkedListing(workspace: string, name: string, path: string, sort: LinkedSort): Listing {
  const [state, setState] = useState<{ key: string; entries: LinkedEntry[]; total: number; status: Listing['status']; loadingMore: boolean }>({ key: '', entries: [], total: 0, status: 'loading', loadingMore: false });
  const key = `${workspace}|${name}|${path}|${sort.by}|${sort.dir}`;
  const current = useRef(key);
  useEffect(() => {
    current.current = key;
  }, [key]);

  useEffect(() => {
    let live = true;
    fetchLinkedPage(workspace, name, { path, sort, offset: 0, limit: PAGE_SIZE }).then(
      (page) => live && setState({ key, entries: page.entries, total: page.total, status: 'ready', loadingMore: false }),
      () => live && setState({ key, entries: [], total: 0, status: 'error', loadingMore: false }),
    );
    return () => {
      live = false;
    };
  }, [workspace, name, path, sort, key]);

  const fresh = state.key === key;
  const entries = fresh ? state.entries : [];
  const loadMore = useCallback(() => {
    if (!fresh || state.loadingMore || state.entries.length >= state.total) return;
    const offset = state.entries.length;
    setState((s) => ({ ...s, loadingMore: true }));
    fetchLinkedPage(workspace, name, { path, sort, offset, limit: PAGE_SIZE }).then(
      (page) => current.current === key && setState((s) => ({ ...s, entries: [...s.entries, ...page.entries], total: page.total, loadingMore: false })),
      () => current.current === key && setState((s) => ({ ...s, loadingMore: false })),
    );
  }, [fresh, state.loadingMore, state.entries, state.total, workspace, name, path, sort, key]);

  return { entries, total: fresh ? state.total : 0, status: fresh ? state.status : 'loading', loadingMore: fresh && state.loadingMore, hasMore: fresh && state.entries.length < state.total, loadMore };
}

/** Tells the server the folder was opened (it refreshes its name index when stale). Fire and forget. */
export function useOpenedLinked(workspace: string, name: string): void {
  useEffect(() => {
    openLinked(workspace, name).catch(() => undefined);
  }, [workspace, name]);
}

/** Name search over the folder's index, after the person stopped typing. `null` while the query is empty. */
export function useLinkedSearch(workspace: string, name: string, query: string): { entries: LinkedEntry[]; status: 'idle' | 'loading' | 'ready' | 'error' } {
  const [result, setResult] = useState<{ q: string; entries: LinkedEntry[]; failed: boolean } | null>(null);
  const q = query.trim();

  useEffect(() => {
    if (!q) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      searchLinked(workspace, name, q).then(
        (entries) => live && setResult({ q, entries, failed: false }),
        () => live && setResult({ q, entries: [], failed: true }),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [workspace, name, q]);

  if (!q) return { entries: [], status: 'idle' };
  if (result?.q !== q) return { entries: [], status: 'loading' };
  return { entries: result.entries, status: result.failed ? 'error' : 'ready' };
}
