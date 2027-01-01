/**
 * @file trashedHereStore.ts
 * @description What was moved to the trash on this device a moment ago, whichever way: the lists of photos, which come from the server page by page and are not synced, leave these out at once, also while the delete still waits in the sync queue and the server would list them. An undo brings them back the same moment.
 * Used by: the trash and restore operations (items/actions/operations.ts), the Photos timeline, albums, the map's photo list, a person's photos.
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';
import { syncSettled } from '@/lib/syncSettled';

/** As long as a timer can wait: an offline device sends its deletes whenever it is back. */
const UNTIL_SENT = 2 ** 31 - 1;

interface TrashedHereState {
  /** By item id; true once the server has the delete. */
  ids: Readonly<Record<string, boolean>>;
  trashed: (ids: readonly string[]) => void;
  /** They are not in the trash (any more): an undo, a restore, a delete that failed. */
  returned: (ids: readonly string[]) => void;
}

export const useTrashedHereStore = create<TrashedHereState>()(
  devtools(
    (set) => ({
      ids: {},
      trashed: (ids) => {
        set((s) => ({ ids: { ...s.ids, ...Object.fromEntries(ids.map((id) => [id, false])) } }), false, 'trashed');
        void syncSettled(UNTIL_SENT).then(() =>
          set((s) => ({ ids: { ...s.ids, ...Object.fromEntries(ids.filter((id) => id in s.ids).map((id) => [id, true])) } }), false, 'trashed/sent'),
        );
      },
      returned: (ids) =>
        set(
          (s) => {
            if (!ids.some((id) => id in s.ids)) return s;
            const back = new Set(ids);
            return { ids: Object.fromEntries(Object.entries(s.ids).filter(([id]) => !back.has(id))) };
          },
          false,
          'returned',
        ),
    }),
    { name: 'TrashedHereStore' },
  ),
);

/** The items without those trashed here. */
export function useWithoutTrashed(items: Item[]): Item[] {
  const ids = useTrashedHereStore((s) => s.ids);
  return useMemo(() => (items.some((item) => item.id in ids) ? items.filter((item) => !(item.id in ids)) : items), [items, ids]);
}

/**
 * Asks the server for a page of photos. One it lists although its delete had reached it before the question was
 * restored since, perhaps on another device: it shows again.
 */
export async function askForPhotos<T extends { items: Item[] }>(ask: () => Promise<T>): Promise<T> {
  const before = useTrashedHereStore.getState().ids;
  const page = await ask();
  const back = page.items.filter((item) => before[item.id] === true).map((item) => item.id);
  if (back.length > 0) useTrashedHereStore.getState().returned(back);
  return page;
}
