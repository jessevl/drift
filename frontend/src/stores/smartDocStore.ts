/**
 * @file smartDocStore.ts
 * @description The rule documents of smart folders, loaded on demand: a document is read through the sync engine (device first, the server when it changed), kept current when another device changes it, and written back through the offline adapter as a whole value. A document that cannot be read is kept as `null`, so a view can say so instead of showing nothing.
 * Based on stores/taskListDocStore.ts
 *
 * Used by: the smart folder view and editor, the sidebar section, the palette and the Drive rows.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { useItemsStore } from '@/stores/itemsStore';
import { parseSmartDoc, type SmartDoc } from '@/items/smartDoc';
import { offlineUpdateItem } from '@/sync/adapter';
import { syncEngine, type SyncEvent } from '@/sync/engine';

interface SmartDocState {
  /** A loaded document by item id; null when the stored rules cannot be read. */
  docs: Record<string, SmartDoc | null>;
  ensure: (id: string) => Promise<void>;
  refresh: (id: string) => Promise<void>;
  /** Replaces the rules; the whole document is written. */
  save: (id: string, doc: SmartDoc) => Promise<void>;
  reset: () => void;
}

const inflight = new Map<string, Promise<void>>();
/** Local writes per item, so a read that started before one does not bring the old value back. */
const localWrites = new Map<string, number>();

export const useSmartDocStore = create<SmartDocState>()(
  devtools(
    (set, get) => ({
      docs: {},

      refresh: async (id) => {
        const startedAt = localWrites.get(id) ?? 0;
        const result = await syncEngine.ensureDoc(id);
        if ((localWrites.get(id) ?? 0) !== startedAt) return;
        if (result.item) set((state) => ({ docs: { ...state.docs, [id]: parseSmartDoc(result.doc) } }), false, 'refresh');
      },

      ensure: (id) => {
        if (id in get().docs) return Promise.resolve();
        const pending = inflight.get(id) ?? get().refresh(id).finally(() => inflight.delete(id));
        inflight.set(id, pending);
        return pending;
      },

      save: async (id, doc) => {
        localWrites.set(id, (localWrites.get(id) ?? 0) + 1);
        set((state) => ({ docs: { ...state.docs, [id]: doc } }), false, 'save');
        await offlineUpdateItem(id, { doc });
      },

      reset: () => {
        inflight.clear();
        localWrites.clear();
        set({ docs: {} }, false, 'reset');
      },
    }),
    { name: 'SmartDocStore' },
  ),
);

/** Follows the sync engine: a changed document is read again if it was loaded. Returns the function that stops following. */
export function connectSmartDocs(): () => void {
  return syncEngine.subscribe((event: SyncEvent) => {
    if (event.type !== 'doc-changed') return;
    const id = (event.data as { id?: string } | undefined)?.id;
    if (id && id in useSmartDocStore.getState().docs) void useSmartDocStore.getState().refresh(id).catch(() => undefined);
  });
}

/** The document of a smart folder: undefined until loaded, null when it cannot be read. */
export function useSmartDoc(id: string | null | undefined): SmartDoc | null | undefined {
  const doc = useSmartDocStore((s) => (id ? s.docs[id] : undefined));
  // The document can only be read once the item is on the device, which on a reload comes after the first render.
  const known = useItemsStore((s) => (id ? s.byId[id] !== undefined : false));
  useEffect(() => {
    if (id && known) void useSmartDocStore.getState().ensure(id).catch(() => undefined);
  }, [id, known]);
  return doc;
}
