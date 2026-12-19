/**
 * @file taskListDocStore.ts
 * @description The documents of task lists, loaded on demand: each holds the list's sections and its view settings (`{sections, viewSettings}`). A list's document is read through the sync engine (device first, the server when it changed), kept current when another device changes it, and written back through the offline adapter as a whole value.
 * Based on planneer@a73f6b2:frontend/src/stores/pagesStore.ts (the page sections and task view fields)
 *
 * Sections and task view fields are one JSON document. The reader keeps
 * keys it does not know, so a newer client's fields survive an edit by an older one.
 * Used by: the task list view, the section manager, the task forms and the board.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { readSections, type Section } from '@/features/tasks/types';
import { readTaskListSettings, type TaskListSettings } from '@/features/tasks/viewConfig';
import { useItemsStore } from '@/stores/itemsStore';
import { offlineUpdateItem } from '@/sync/adapter';
import { syncEngine, type SyncEvent } from '@/sync/engine';

export interface TaskListDoc {
  sections: Section[];
  settings: TaskListSettings;
  /** The document as stored, to write back with its unknown keys intact. */
  raw: Record<string, unknown>;
}

interface TaskListDocState {
  docs: Record<string, TaskListDoc>;
  /** Loads the document of a list (once; later calls return at once). */
  ensure: (id: string) => Promise<void>;
  /** Reads the list's document again (another device changed it). */
  refresh: (id: string) => Promise<void>;
  /** Changes the sections and/or the view settings; the whole document is written. */
  update: (id: string, patch: { sections?: Section[]; settings?: TaskListSettings }) => Promise<void>;
  reset: () => void;
}

const inflight = new Map<string, Promise<void>>();

function parseDoc(json: string | null): TaskListDoc {
  let raw: Record<string, unknown> = {};
  if (json) {
    try {
      const parsed: unknown = JSON.parse(json);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
    } catch {
      // A document that is not JSON reads as empty; the next write replaces it.
    }
  }
  return { sections: readSections(raw), settings: readTaskListSettings(raw.viewSettings), raw };
}

/** Local changes per list, so a read that started before one does not overwrite it. */
const localWrites = new Map<string, number>();

export const useTaskListDocStore = create<TaskListDocState>()(
  devtools(
    (set, get) => ({
      docs: {},

      refresh: async (id) => {
        const startedAt = localWrites.get(id) ?? 0;
        const result = await syncEngine.ensureDoc(id);
        // A read that started before a local change (opening the list, then switching to the board at once) would
        // bring the old value back; the engine announces the saved value again, and that read applies.
        if ((localWrites.get(id) ?? 0) !== startedAt) return;
        if (result.item) set((state) => ({ docs: { ...state.docs, [id]: parseDoc(result.doc) } }), false, 'refresh');
      },

      ensure: (id) => {
        if (get().docs[id]) return Promise.resolve();
        const pending = inflight.get(id) ?? get().refresh(id).finally(() => inflight.delete(id));
        inflight.set(id, pending);
        return pending;
      },

      update: async (id, patch) => {
        const current = get().docs[id] ?? parseDoc(null);
        const sections = patch.sections ?? current.sections;
        const settings = patch.settings ?? current.settings;
        const raw = { ...current.raw, sections, viewSettings: settings };
        localWrites.set(id, (localWrites.get(id) ?? 0) + 1);
        set((state) => ({ docs: { ...state.docs, [id]: { sections, settings, raw } } }), false, 'update');
        await offlineUpdateItem(id, { doc: raw });
      },

      reset: () => {
        inflight.clear();
        localWrites.clear();
        set({ docs: {} }, false, 'reset');
      },
    }),
    { name: 'TaskListDocStore' },
  ),
);

/** Follows the sync engine: a changed document is read again if it was loaded. Returns the function that stops following. */
export function connectTaskListDocs(): () => void {
  return syncEngine.subscribe((event: SyncEvent) => {
    if (event.type !== 'doc-changed') return;
    const id = (event.data as { id?: string } | undefined)?.id;
    if (id && useTaskListDocStore.getState().docs[id]) void useTaskListDocStore.getState().refresh(id).catch(() => undefined);
  });
}

/** The document of a list (null until loaded), loading it on first use. A list the device has not received yet has no document to read: the read is tried again when the list arrives, so the list never stays on its defaults. */
export function useTaskListDoc(listId: string | null | undefined): TaskListDoc | null {
  const doc = useTaskListDocStore((s) => (listId ? (s.docs[listId] ?? null) : null));
  const known = useItemsStore((s) => (listId ? s.byId[listId] !== undefined : false));
  useEffect(() => {
    if (listId) void useTaskListDocStore.getState().ensure(listId).catch(() => undefined);
  }, [listId, known]);
  return doc;
}
