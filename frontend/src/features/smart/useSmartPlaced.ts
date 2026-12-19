/**
 * @file useSmartPlaced.ts
 * @description The smart folders that show in one place (the rail, or all of them), with their live counts: the built-ins the person kept and the stored folders whose placement (the person's own choice in `users.preferences.smart`, else the document's default) includes that place. Counts the device can compute it computes at once; the server is asked once, in one batch, about the rest.
 * Used by: the rail entries and the smart folders overview.
 */
import { useEffect, useMemo } from 'react';
import { useItemsStore } from '@/stores/itemsStore';
import { useSmartCountsStore } from '@/stores/smartCountsStore';
import { useSmartDocStore } from '@/stores/smartDocStore';
import { useSmartPrefsStore } from '@/stores/smartPrefsStore';
import { countStyle, placedEntries, smartEntries, smartItems, type SmartEntry } from '@/stores/selectors/smart';
import { useSmartCounts } from '@/stores/useSmartCounts';
import { countsLocally, useLocalSmartCounts } from './useLocalSmartCounts';

export interface PlacedSmart {
  entry: SmartEntry;
  /** The match count, undefined until known. */
  total: number | undefined;
  /** The count text: "999+" when the server capped it. */
  countLabel: string | undefined;
  style: 'attention' | 'quiet' | null;
}

/** `'all'` ignores placement. */
export function useSmartPlaced(place: 'rail' | 'all'): PlacedSmart[] {
  const byId = useItemsStore((s) => s.byId);
  const docs = useSmartDocStore((s) => s.docs);
  const overrides = useSmartPrefsStore((s) => s.overrides);
  const hiddenBuiltins = useSmartPrefsStore((s) => s.hiddenBuiltins);
  const counts = useSmartCountsStore((s) => s.counts);

  const items = useMemo(() => smartItems(byId), [byId]);
  // The rules of every stored folder are needed to know where it shows and what it counts.
  useEffect(() => {
    for (const item of items) void useSmartDocStore.getState().ensure(item.id).catch(() => undefined);
  }, [items]);

  const prefs = useMemo(() => ({ overrides, hiddenBuiltins }), [overrides, hiddenBuiltins]);
  const entries = useMemo(() => placedEntries(smartEntries(items, docs, prefs), place, prefs), [items, docs, prefs, place]);
  // What the device can count by itself it counts at once (offline too); the server is asked only about the rest.
  const local = useLocalSmartCounts(useMemo(() => entries.map((e) => ({ key: e.key, doc: e.doc })), [entries]));
  useSmartCounts(useMemo(() => entries.filter((e) => !countsLocally(e.doc)).map((e) => (e.builtin ? { key: e.key, doc: e.doc } : { key: e.key })), [entries]));

  return useMemo(
    () =>
      entries.map((entry) => {
        const total = local[entry.key] ?? counts[entry.key]?.total;
        return {
          entry,
          total,
          countLabel: total === undefined ? undefined : local[entry.key] === undefined && counts[entry.key]?.capped ? '999+' : String(total),
          style: countStyle(entry, total),
        };
      }),
    [entries, counts, local],
  );
}
