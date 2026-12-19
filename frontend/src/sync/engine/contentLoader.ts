/**
 * @file contentLoader.ts
 * @description Makes sure the document of an item is on the device, for the view that opens it.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/contentLoader.ts
 *
 * Documents load on demand: from IndexedDB when it is fresh, from the server when somebody changed the item since the
 * device last looked, and from IndexedDB alone when offline or when the item was created here and is not on the server yet.
 * Used by: the engine.
 */
import { fetchItem, fetchItemDoc } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import { devLog } from '@/lib/config';
import { tick } from '../crdt';
import { getLocalDoc, getLocalItem, saveLocalDoc, saveLocalItem } from '../offlineDb';
import { isDocPending, mergeServerDoc } from './docMerge';
import { mergeServerItem } from './itemMerge';
import { noteMergedVersion } from './serverResult';
import { is404Error, parseServerTime, runExclusive, stripItemMetadata } from './utils';

/** The outcome of `ensureItemDoc`. */
export interface ItemDocResult {
  item: Item | null;
  /** The document as a JSON string; null when the item has none on the device. */
  doc: string | null;
  /** True when a document is available (full or partial). */
  contentAvailableOffline: boolean;
  /** True when the document was built from patches only and never fetched in full. */
  contentMayBeIncomplete: boolean;
}

const NOT_FOUND: ItemDocResult = { item: null, doc: null, contentAvailableOffline: false, contentMayBeIncomplete: false };

async function localResult(id: string): Promise<ItemDocResult> {
  const item = await getLocalItem(id);
  if (!item) return NOT_FOUND;
  const row = await getLocalDoc(id);
  const hasDoc = row?.doc != null;
  return {
    item: stripItemMetadata(item),
    doc: row?.doc ?? null,
    contentAvailableOffline: hasDoc,
    contentMayBeIncomplete: hasDoc && (row?.fetchedAt ?? 0) === 0,
  };
}

type FullDoc = Awaited<ReturnType<typeof fetchItemDoc>>;

/** How long a document fetched ahead of its view stays usable: the press that asked for it opens the page within moments. */
const PREFETCH_FRESH_MS = 5000;
const prefetched = new Map<string, { at: number; full: Promise<FullDoc | undefined> }>();

/**
 * Starts fetching an item's document before its view asks for it (a press on its link): the request is on its way
 * while the app draws the view, instead of after the device's copy was read. `ensureItemDoc` takes it up.
 */
export function prefetchItemDoc(id: string): void {
  const now = Date.now();
  for (const [key, entry] of prefetched) if (now - entry.at > PREFETCH_FRESH_MS) prefetched.delete(key);
  if (prefetched.has(id)) return;
  // undefined: the fetch failed, and the view fetches as it always does.
  prefetched.set(id, { at: now, full: fetchItemDoc(id).catch(() => undefined) });
}

function takePrefetched(id: string): Promise<FullDoc | undefined> | null {
  const entry = prefetched.get(id);
  prefetched.delete(id);
  return entry && Date.now() - entry.at <= PREFETCH_FRESH_MS ? entry.full : null;
}

/**
 * Returns an item with its document, loading the document from the server when the device's copy may be stale.
 * `forceRefresh` always asks the server (for a page reload).
 */
export async function ensureItemDoc(id: string, isOnline: boolean, forceRefresh = false): Promise<ItemDocResult> {
  if (!id) return NOT_FOUND;
  const early = takePrefetched(id);
  const local = await getLocalItem(id);
  if (!local) return NOT_FOUND;
  const row = await getLocalDoc(id);

  if (!isOnline) return localResult(id);

  // Created or edited here and not pushed yet: the server's copy is older or missing.
  if (local._syncStatus === 'pending' || isDocPending(row)) {
    devLog(`[SyncEngine] Item ${id} has pending changes - using the local document`);
    return { ...(await localResult(id)), contentAvailableOffline: true, contentMayBeIncomplete: false };
  }

  // Fetched ahead (in full, so it also tells whether the device's copy is current).
  const ahead = early && !forceRefresh ? await early : undefined;
  if (!forceRefresh && row?.doc != null && row.fetchedAt > 0) {
    try {
      const remote = ahead === undefined ? await fetchItem(id) : (ahead?.item ?? null);
      if (remote && parseServerTime(remote.updated) <= row.fetchedAt) {
        devLog(`[SyncEngine] Item ${id} - using the cached document (no remote changes)`);
        return localResult(id);
      }
    } catch {
      // Could not tell whether it changed: fetch in full below.
    }
  }

  try {
    const full = ahead === undefined ? await fetchItemDoc(id) : ahead;
    if (!full) return localResult(id);

    await runExclusive(async () => {
      const current = await getLocalItem(id);
      const currentRow = await getLocalDoc(id);
      const hlc = tick();
      const fetchedAt = parseServerTime(full.item.updated);
      const merge = mergeServerDoc({
        type: full.item.type,
        id,
        workspace: full.item.workspace,
        row: currentRow,
        serverDoc: full.doc,
        serverUpdated: full.item.updated,
        hlc,
        fetchedAt,
        localDocHLC: current?._fieldHLCs.doc,
      });
      await saveLocalDoc(merge.row);
      await saveLocalItem(mergeServerItem(current, full.item, hlc, isDocPending(currentRow)));
      noteMergedVersion(id, full.item.updated);
    });
    return { ...(await localResult(id)), contentAvailableOffline: true, contentMayBeIncomplete: false };
  } catch (error) {
    // A 404 is expected for an item created offline whose create has not reached the server yet.
    devLog(is404Error(error) ? `[SyncEngine] Item ${id} is not on the server - using the local document` : '[SyncEngine] Failed to fetch the document:', error);
    return localResult(id);
  }
}
