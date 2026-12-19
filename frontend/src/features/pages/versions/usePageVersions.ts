/**
 * @file usePageVersions.ts
 * @description Loads a page's history for the Versions tab: the first page with the current version on top, further pages on request, and a refresh after any change. It reloads (at most every 3 seconds) when the page itself changes, so "Current" stays honest while someone edits.
 * Used by: PageVersionsTab.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { listPageVersions, type PageVersion } from '@/api/pageVersionsApi';
import { useOnServer } from '@/lib/serverKnown';
import { peekPageVersions } from '@/api/pageVersionsPeek';

interface Loaded {
  itemId: string;
  versions: PageVersion[];
  next: string;
  failed: boolean;
}

const REFRESH_EVERY_MS = 3_000;

export function usePageVersions(itemId: string, updated: string) {
  const [loaded, setLoaded] = useState<Loaded | null>(() => {
    const peek = peekPageVersions(itemId);
    return peek ? { itemId, versions: peek.versions, next: peek.next, failed: false } : null;
  });
  const [more, setMore] = useState(false);
  const lastLoadRef = useRef(0);

  // A page made a moment ago has no history on the server yet; the list starts empty and loads once the server has the page.
  const onServer = useOnServer(itemId);
  const refresh = useCallback(async () => {
    lastLoadRef.current = Date.now();
    if (!onServer) {
      setLoaded({ itemId, versions: [], next: '', failed: false });
      return;
    }
    try {
      const page = await listPageVersions(itemId);
      setLoaded({ itemId, versions: page.versions, next: page.next, failed: false });
    } catch {
      setLoaded((current) => (current?.itemId === itemId ? { ...current, failed: true } : { itemId, versions: [], next: '', failed: true }));
    }
  }, [itemId, onServer]);

  useEffect(() => {
    const wait = Math.max(0, lastLoadRef.current + REFRESH_EVERY_MS - Date.now());
    const timer = window.setTimeout(() => void refresh(), loaded?.itemId === itemId ? wait : 0);
    return () => window.clearTimeout(timer);
    // `updated` is the trigger: a save of the page; `loaded` is read only to tell a first load from a refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, updated, refresh]);

  const loadMore = useCallback(async () => {
    if (!loaded?.next) return;
    setMore(true);
    try {
      const page = await listPageVersions(itemId, loaded.next);
      setLoaded({ itemId, versions: [...loaded.versions, ...page.versions], next: page.next, failed: false });
    } catch {
      setLoaded({ ...loaded, failed: true });
    } finally {
      setMore(false);
    }
  }, [itemId, loaded]);

  const shown = loaded?.itemId === itemId ? loaded : null;
  return { versions: shown?.versions ?? null, next: shown?.next ?? '', failed: shown?.failed ?? false, loadingMore: more, refresh, loadMore };
}
