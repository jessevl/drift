/**
 * @file relatedRowsStore.ts
 * @description The titles of the rows a relation cell points at: relation cells hold row ids, and a cell shows the related row's primary field. Titles are fetched in batches (one request per base per frame, 200 ids at most). A title is kept while it is fresh (`TITLE_TTL_MS`) and read again when a cell that shows it mounts later, and `refresh` re-reads the titles of rows that changed on this device or arrived from the server, so a renamed related row shows its new name; while a cell shows titles of a base that is closed here, `watchRelatedBase` follows that base's announcements and re-reads them at once. A title that cannot be read yet shows as an ellipsis, and a row that is gone as "Deleted row".
 * Used by: relation cells, the relation picker.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchRowsById, toBaseRow } from '@/api/baseRowsApi';
import { subscribeToFolder, subscribeToReconnect } from '@/api/itemsApi';
import { cellOf } from '@/items/bases/evaluate';
import { cellText } from '@/items/bases/format';
import { useBaseDocStore } from './baseDocStore';

/** How long a title is trusted before a cell that mounts asks for it again (a cell that stays mounted follows the base's announcements instead, see `watchRelatedBase`). */
export const TITLE_TTL_MS = 30_000;
/** When each title was read, by `base|id`; kept out of the state so a re-read does not re-render cells that show the same title. */
const readAt = new Map<string, number>();

/** '' while unknown, `null` for a row that does not exist. */
type Title = string | null;

interface RelatedState {
  titles: Record<string, Record<string, Title>>;
  /** Remembers a title the caller already knows (a row just created or picked). */
  remember: (baseId: string, id: string, title: string) => void;
  request: (baseId: string, ids: readonly string[]) => void;
  /** Reads the titles of rows again: `ids` of the base that changed, or every title it holds when many rows did (`null`). */
  refresh: (baseId: string, ids: readonly string[] | null) => void;
  reset: () => void;
}

const pending = new Map<string, Set<string>>();
let scheduled = false;

async function flush(set: (fn: (s: RelatedState) => Partial<RelatedState>) => void): Promise<void> {
  const batches = [...pending.entries()];
  pending.clear();
  scheduled = false;
  for (const [baseId, idSet] of batches) {
    await useBaseDocStore.getState().ensure(baseId).catch(() => undefined);
    const doc = useBaseDocStore.getState().docs[baseId];
    const primary = doc?.fields[doc.primaryField];
    const ids = [...idSet];
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      try {
        const rows = await fetchRowsById(baseId, chunk);
        const found = new Map(rows.map((r) => [r.id, r]));
        for (const id of chunk) readAt.set(`${baseId}|${id}`, Date.now());
        set((s) => ({
          titles: {
            ...s.titles,
            [baseId]: {
              ...s.titles[baseId],
              ...Object.fromEntries(
                chunk.map((id) => {
                  const row = found.get(id);
                  if (!row || row.deleted !== '') return [id, null] as const;
                  const local = toBaseRow(row, '', baseId);
                  return [id, primary ? cellText(primary, cellOf(local, primary)) : ''] as const;
                }),
              ),
            },
          },
        }));
      } catch {
        // Offline or not readable: the cells keep showing an ellipsis and ask again next time they mount.
      }
    }
  }
}

function schedule(baseId: string, ids: readonly string[], apply: (fn: (s: RelatedState) => Partial<RelatedState>) => void): void {
  if (ids.length === 0) return;
  const queued = pending.get(baseId) ?? new Set<string>();
  ids.forEach((id) => queued.add(id));
  pending.set(baseId, queued);
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => void flush(apply), 16);
}

export const useRelatedRowsStore = create<RelatedState>()(
  devtools(
    (set, get) => ({
      titles: {},
      remember: (baseId, id, title) => {
        readAt.set(`${baseId}|${id}`, Date.now());
        set((s) => ({ titles: { ...s.titles, [baseId]: { ...s.titles[baseId], [id]: title } } }), false, 'remember');
      },
      request: (baseId, ids) => {
        const known = get().titles[baseId] ?? {};
        const now = Date.now();
        // A stale title keeps showing while it is read again.
        const missing = ids.filter((id) => known[id] === undefined || now - (readAt.get(`${baseId}|${id}`) ?? 0) > TITLE_TTL_MS);
        schedule(baseId, missing, (fn) => set(fn, false, 'titles'));
      },
      refresh: (baseId, ids) => {
        const known = get().titles[baseId] ?? {};
        const wanted = (ids ?? Object.keys(known)).filter((id) => known[id] !== undefined);
        schedule(baseId, wanted, (fn) => set(fn, false, 'titles'));
      },
      reset: () => {
        pending.clear();
        readAt.clear();
        set({ titles: {} }, false, 'reset');
      },
    }),
    { name: 'RelatedRowsStore' },
  ),
);

const watching = new Map<string, { count: number; stop: () => void }>();

/**
 * Follows the row announcements of a base while a cell shows its titles, so a rename in a base that is closed on this
 * device reaches the cell within the server's 250 ms debounce instead of after the TTL. Calls are counted; the
 * subscription ends with the last stop.
 */
export function watchRelatedBase(baseId: string): () => void {
  const existing = watching.get(baseId);
  if (existing) {
    existing.count += 1;
  } else {
    const reread = () => useRelatedRowsStore.getState().refresh(baseId, null);
    const stopFolder = subscribeToFolder(`base:${baseId}`, reread);
    const stopReconnect = subscribeToReconnect(reread);
    watching.set(baseId, {
      count: 1,
      stop: () => {
        stopFolder();
        stopReconnect();
      },
    });
  }
  return () => {
    const w = watching.get(baseId);
    if (!w) return;
    w.count -= 1;
    if (w.count <= 0) {
      w.stop();
      watching.delete(baseId);
    }
  };
}

/** The titles of related rows in order of `ids` ('…' while loading, "Deleted row" for a missing one). */
export function useRelatedTitles(baseId: string, ids: readonly string[]): string[] {
  const titles = useRelatedRowsStore((s) => s.titles[baseId]);
  const key = ids.join(',');
  const shown = ids.length > 0;
  useEffect(() => (baseId && shown ? watchRelatedBase(baseId) : undefined), [baseId, shown]);
  useEffect(() => {
    if (baseId && ids.length > 0) useRelatedRowsStore.getState().request(baseId, ids);
    // `key` stands for `ids`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseId, key]);
  return ids.map((id) => {
    const t = titles?.[id];
    return t === undefined ? '…' : t === null ? 'Deleted row' : t === '' ? 'Untitled' : t;
  });
}
