/**
 * @file journalDays.ts
 * @description The days that have a journal entry: the pages named `YYYY-MM-DD` in the Journal folder.
 * Used by: Home's Journal pill and its desk.
 */
import { useMemo } from 'react';
import { entryDays } from '@/items/streak';
import { useItemsStore } from '@/stores/itemsStore';

export function useJournalDays(): Set<string> {
  const byId = useItemsStore((s) => s.byId);
  return useMemo(() => {
    const folder = Object.values(byId).find((item) => item.system === 'journal' && !item.deleted);
    return entryDays(folder ? Object.values(byId).filter((item) => item.parent === folder.id && !item.deleted).map((item) => item.name) : []);
  }, [byId]);
}
