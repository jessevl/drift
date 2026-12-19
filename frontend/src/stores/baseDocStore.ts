/**
 * @file baseDocStore.ts
 * @description The documents of bases (schema and views), loaded on demand: read through the sync engine (device first, the server when it changed), kept current when another device changes it, and written back through the offline adapter (the sync engine sends only the fields and views that changed).
 * Based on planneer@a73f6b2:frontend/src/stores/pagesStore.ts (the document read and write path)
 *
 * The document is small (fields and views, never rows) and merges key by key (`sync/baseDocMerge.ts`): two devices editing
 * different views or fields at the same moment both keep their change; the same key resolves in arrival order at the server.
 * A change to a locked view is refused here before it reaches the document (the server refuses it too).
 * Used by: the base view, the toolbar, the field and view menus, the row store (the schema validates cell writes).
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { toastError } from '@frameer/components';
import { lockedViewChanged } from '@/items/bases/locks';
import { withResultTypes } from '@/items/bases/resultTypes';
import { readBaseDoc, type BaseDoc } from '@/items/bases/types';
import { offlineUpdateItem } from '@/sync/adapter';
import { syncEngine, type SyncEvent } from '@/sync/engine';

interface BaseDocState {
  docs: Record<string, BaseDoc>;
  /** Loads the document of a base (once; later calls return at once). */
  ensure: (id: string) => Promise<void>;
  /** Reads the document again (another device changed it). */
  refresh: (id: string) => Promise<void>;
  /** Changes the document: `change` gets the current one and returns the next, which is saved as a whole. */
  update: (id: string, change: (doc: BaseDoc) => BaseDoc) => Promise<void>;
  reset: () => void;
}

const inflight = new Map<string, Promise<void>>();
/** Local changes per base, so a read that started before one does not bring back an older value. */
const localWrites = new Map<string, number>();

/** How often and how long a base the device does not hold yet is asked for again (a base opened right after it was made). */
export const DOC_RETRY_MS = 400;
const DOC_RETRIES = 25;

/**
 * Reads the document, and again while the device does not hold the base yet. Opening a base a moment after it was created
 * finds no item on the device (it arrives with the next sync event); giving up then left the view empty for good.
 */
async function loadWithRetry(id: string, get: () => BaseDocState): Promise<void> {
  for (let attempt = 0; attempt <= DOC_RETRIES; attempt++) {
    await get().refresh(id);
    if (get().docs[id]) return;
    await new Promise((resolve) => setTimeout(resolve, DOC_RETRY_MS));
  }
}

export const useBaseDocStore = create<BaseDocState>()(
  devtools(
    (set, get) => ({
      docs: {},

      refresh: async (id) => {
        const startedAt = localWrites.get(id) ?? 0;
        const result = await syncEngine.ensureDoc(id);
        if ((localWrites.get(id) ?? 0) !== startedAt) return;
        if (result.item) set((state) => ({ docs: { ...state.docs, [id]: readBaseDoc(result.doc) } }), false, 'refresh');
      },

      ensure: (id) => {
        if (get().docs[id]) return Promise.resolve();
        const pending = inflight.get(id) ?? loadWithRetry(id, get).finally(() => inflight.delete(id));
        inflight.set(id, pending);
        return pending;
      },

      update: async (id, change) => {
        const current = get().docs[id];
        if (!current) return;
        const changed = change(current);
        // A schema change keeps the computed fields' result types current, as the server will store them.
        const next = changed.fields === current.fields ? changed : withResultTypes(changed);
        const locked = lockedViewChanged(current, next);
        if (locked !== null) {
          toastError(`The view “${locked}” is locked. Unlock it to change it.`);
          return;
        }
        localWrites.set(id, (localWrites.get(id) ?? 0) + 1);
        set((state) => ({ docs: { ...state.docs, [id]: next } }), false, 'update');
        await offlineUpdateItem(id, { doc: next });
      },

      reset: () => {
        inflight.clear();
        localWrites.clear();
        set({ docs: {} }, false, 'reset');
      },
    }),
    { name: 'BaseDocStore' },
  ),
);

/** Follows the sync engine: a changed document is read again if it was loaded. Returns the function that stops following. */
export function connectBaseDocs(): () => void {
  return syncEngine.subscribe((event: SyncEvent) => {
    if (event.type !== 'doc-changed') return;
    const id = (event.data as { id?: string } | undefined)?.id;
    if (id && useBaseDocStore.getState().docs[id]) void useBaseDocStore.getState().refresh(id).catch(() => undefined);
  });
}

/** The document of a base (null until loaded), loading it on first use. */
export function useBaseDoc(baseId: string | null | undefined): BaseDoc | null {
  const doc = useBaseDocStore((s) => (baseId ? (s.docs[baseId] ?? null) : null));
  useEffect(() => {
    if (baseId) void useBaseDocStore.getState().ensure(baseId).catch(() => undefined);
  }, [baseId]);
  return doc;
}
