/**
 * @file useLinkedRows.ts
 * @description The records of bases whose page or item cells point at an item ("In bases" in the Info panel, with "Show in base" for a page made from a record). The server reads the rows' `base_links` (`GET /api/items/{id}/base-rows`).
 * Used by: the Info panel.
 */
import { useEffect, useState } from 'react';
import { fetchLinkedRows, type LinkedRow } from '@/api/baseConnectedApi';

/** The records pointing at `itemId`, or null while loading. Reloads when `version` changes. Offline: none. */
export function useLinkedRows(itemId: string | null | undefined, version = ''): LinkedRow[] | null {
  const [loaded, setLoaded] = useState<{ key: string; rows: LinkedRow[] } | null>(null);
  const key = itemId ? `${itemId}:${version}` : '';

  useEffect(() => {
    if (!itemId) return;
    let current = true;
    fetchLinkedRows(itemId)
      .then((rows) => current && setLoaded({ key, rows }))
      .catch(() => current && setLoaded({ key, rows: [] }));
    return () => {
      current = false;
    };
  }, [itemId, key]);

  return loaded?.key === key && key !== '' ? loaded.rows : null;
}
