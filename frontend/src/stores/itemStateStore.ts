/**
 * @file itemStateStore.ts
 * @description Which items the signed-in user starred, loaded for the open workspace, and the debounced "opened" mark that feeds Recent. Toggling updates the store at once and saves in the background (a failed save is undone and reported).
 *
 * The Recent and Starred lists are server queries (`homeStore`); this store only holds the marks.
 * Used by: the item actions, the rows' star marks, the views that open items.
 */
import { isLocalOnly } from '@/lib/serverKnown';
import { useItemsStore } from './itemsStore';
import { usePhotoFavoritesStore } from './photoFavoritesStore';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchItemStates, saveItemState, saveOpened, type ItemStateRow } from '@/api/itemStateApi';

/** One write per item per minute is enough for a Recent list; opening the same item again sooner is not sent. */
const OPENED_INTERVAL_MS = 60_000;

interface ItemStateStore {
  /** Rows by item id. */
  byItem: Record<string, ItemStateRow>;
  load: (workspace: string) => Promise<void>;
  /** Sets one flag of an item. Resolves false when the save failed (the flag is back to what it was). */
  setFlag: (itemId: string, flag: 'starred', value: boolean) => Promise<boolean>;
  /** Records that the user opened the item, at most once a minute per item. Failures are ignored: Recent is a convenience. */
  recordOpened: (itemId: string, at?: number) => void;
  reset: () => void;
}

/** The Photos pane counts favorites among photos and videos: an item the items store knows must be one; one it does not know is a timeline photo. */
function mayBeAPhoto(itemId: string): boolean {
  const item = useItemsStore.getState().byId[itemId];
  return !item || (item.type === 'file' && /^(image|video)\//.test(item.mime ?? ''));
}

const lastSent = new Map<string, number>();
/**
 * Local writes in order. A save's answer or a full load may arrive after a newer local change to the same item
 * (star, then unstar at once): applying it would undo that change, so each item remembers its last write and older
 * answers are dropped.
 */
let writeSeq = 0;
const lastWrite = new Map<string, number>();

export const useItemStateStore = create<ItemStateStore>()(
  devtools(
    (set, get) => ({
      byItem: {},
      load: async (workspace) => {
        const startedAt = writeSeq;
        try {
          const rows = await fetchItemStates(workspace);
          set((s) => {
            const byItem: Record<string, ItemStateRow> = Object.fromEntries(rows.map((row) => [row.item, row]));
            // Items changed here after the load started keep their local row.
            for (const [itemId, seq] of lastWrite) {
              if (seq <= startedAt) continue;
              const local = s.byItem[itemId];
              if (local) byItem[itemId] = local;
              else delete byItem[itemId];
            }
            return { byItem };
          }, false, 'load');
        } catch {
          // Offline or not allowed: the marks stay empty and toggling reports its own failure.
        }
      },
      setFlag: async (itemId, flag, value) => {
        const before = get().byItem[itemId];
        const optimistic: ItemStateRow = { item: itemId, [flag]: value };
        const mine = ++writeSeq;
        lastWrite.set(itemId, mine);
        set((s) => ({ byItem: { ...s.byItem, [itemId]: optimistic } }), false, 'setFlag');
        const moved = flag === 'starred' && (before?.starred === true) !== value && mayBeAPhoto(itemId);
        if (moved) usePhotoFavoritesStore.getState().move(value ? 1 : -1);
        try {
          const saved = await saveItemState(itemId, { [flag]: value });
          if (lastWrite.get(itemId) === mine) set((s) => ({ byItem: { ...s.byItem, [itemId]: saved } }), false, 'setFlag/saved');
          return true;
        } catch {
          if (lastWrite.get(itemId) !== mine) return false;
          if (moved) usePhotoFavoritesStore.getState().move(value ? -1 : 1);
          set((s) => {
            const byItem = { ...s.byItem };
            if (before) byItem[itemId] = before;
            else delete byItem[itemId];
            return { byItem };
          }, false, 'setFlag/undo');
          return false;
        }
      },
      recordOpened: (itemId, at = Date.now()) => {
        // A page made a moment ago is not on the server yet; it is in Recent through its own save.
        if (isLocalOnly(itemId)) return;
        const previous = lastSent.get(itemId);
        if (previous !== undefined && at - previous < OPENED_INTERVAL_MS) return;
        lastSent.set(itemId, at);
        saveOpened(itemId).catch(() => lastSent.delete(itemId));
      },
      reset: () => {
        lastSent.clear();
        lastWrite.clear();
        set({ byItem: {} }, false, 'reset');
      },
    }),
    { name: 'ItemStateStore' },
  ),
);
