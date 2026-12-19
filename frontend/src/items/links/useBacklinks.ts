/**
 * @file useBacklinks.ts
 * @description The items whose documents link to or embed a given item ("Linked from" in the Info panel). The server derives the links when a document is saved (`item_links`) and answers `GET /api/items/{id}/backlinks`.
 * Ported from planneer@a73f6b2:frontend/src/hooks/useBacklinks.ts
 *
 * The server's index makes this a single query.
 * Used by: the Info panel.
 */
import { useEffect, useState } from 'react';
import { fetchBacklinks, fetchTaskBacklinks } from '@/api/homeApi';
import { useOnServer } from '@/lib/serverKnown';
import type { Item } from '@/items/types';

/** The items linking to `targetId`, or null while loading (and for no target). Reloads when `version` changes (the target's `updated`). `kind` says whether the target is an item or a task (tasks are mentioned with `@`). */
export function useBacklinks(targetId: string | null | undefined, version = '', kind: 'item' | 'task' = 'item'): Item[] | null {
  const [loaded, setLoaded] = useState<{ key: string; items: Item[] } | null>(null);
  // An item made a moment ago is not on the server yet and nothing can link to it: no request (it would answer 404) until the server has it.
  const onServer = useOnServer(targetId);
  const key = targetId ? `${kind}:${targetId}:${version}` : '';

  useEffect(() => {
    if (!targetId) return;
    if (!onServer) return;
    let current = true;
    (kind === 'task' ? fetchTaskBacklinks : fetchBacklinks)(targetId)
      .then((items) => current && setLoaded({ key, items }))
      .catch(() => current && setLoaded({ key, items: [] }));
    return () => {
      current = false;
    };
  }, [targetId, key, kind, onServer]);

  if (key !== '' && !onServer) return [];
  return loaded?.key === key && key !== '' ? loaded.items : null;
}
