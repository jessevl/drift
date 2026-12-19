/**
 * @file optimisticOperations.ts
 * @description The local effect of copy, demote and restore while they wait in the queue, so an offline device shows the
 * result at once (as it already does for move, rename and promote). The server's answer replaces it when the operation
 * replays; a rejection rolls it back by refreshing the records the operation names (see `queueProcessor.ts`).
 * Used by: the engine.
 */
import { generateId } from '@/api/client';
import { getCrdtFields, splitExtension } from '@/items/registry';
import { createFieldHLCs, tick, updateFieldHLCs } from '../crdt';
import { ROOT_FOLDER } from './types';
import { runExclusive } from './utils';
import type { CopyHandle } from './copyOutcomes';
import { pathUnder } from './localOperations';
import type { Item } from '@/items/types';
import { deleteLocalItem, getLocalItem, offlineDb, queueOperation, type OfflineDoc, type OfflineItem } from '../offlineDb';

/** A name for the copy that does not clash (ignoring case) with the items the device knows in the target folder. */
export function copyName(name: string, type: OfflineItem['type'], taken: Set<string>): string {
  const { base, ext } = splitExtension(name, type);
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ext}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Copies items (and what the device holds below them) into a folder under temporary ids and queues the copy. The server
 * makes the real copies with ids of its own: the temporaries are listed in the operation so its replay (or rejection)
 * removes them. Returns the operation and the temporary ids. `held` are the rows of items the device does not keep (files, folders outside the
 * sync set), so their copies show at once too, without what is inside a folder.
 */
export function recordLocalCopy(workspaceId: string, ids: string[], target: string, held: ReadonlyMap<string, Item> = new Map(), listedNames: readonly string[] = []): Promise<CopyHandle> {
  return runExclusive(async () => {
    const hlc = tick();
    const parent = target === ROOT_FOLDER ? '' : target;
    const base = await pathUnder(target);
    const siblings = await offlineDb.items.where('workspace').equals(workspaceId).filter((i) => i.parent === parent && i._syncStatus !== 'deleted').toArray();
    // The folder's files are listed, not synced: the caller's listing names them, so a pasted copy shows its "(2)" name at once.
    const taken = new Set([...siblings.map((i) => i.name), ...listedNames].map((name) => name.toLowerCase()));
    const copies: OfflineItem[] = [];
    const docs: OfflineDoc[] = [];

    for (const id of ids) {
      const source = (await getLocalItem(id)) ?? asOfflineItem(held.get(id), hlc);
      if (!source || source._syncStatus === 'deleted') continue;
      const below = await offlineDb.items.where('workspace').equals(workspaceId).filter((i) => i.path.startsWith(`${source.path}${id}/`) && i._syncStatus !== 'deleted').toArray();
      const idMap = new Map<string, string>([[id, generateId()], ...below.map((i): [string, string] => [i.id, generateId()])]);
      const mapId = (value: string): string => idMap.get(value) ?? value;
      const mapPath = (path: string): string => base + path.slice(source.path.length).split('/').map(mapId).join('/');
      for (const original of [source, ...below]) {
        const root = original.id === id;
        copies.push({
          ...original,
          id: mapId(original.id),
          parent: root ? parent : mapId(original.parent),
          path: root ? base : mapPath(original.path),
          name: root ? copyName(original.name, original.type, taken) : original.name,
          index: original.index ? mapId(original.index) : '',
          // The server owns the real copies; nothing of these is pushed.
          _syncStatus: 'synced',
          _hlc: hlc,
          _fieldHLCs: createFieldHLCs({}, getCrdtFields(original.type), hlc),
          _base: undefined,
        });
        const row = await offlineDb.itemDocs.get(original.id);
        if (row?.doc != null) docs.push({ ...row, id: mapId(original.id), lastSyncedDoc: row.doc, blockHLCs: {}, deletedBlocks: {}, fetchedAt: 0 });
      }
    }
    if (copies.length > 0) {
      await offlineDb.transaction('rw', offlineDb.items, offlineDb.itemDocs, async () => {
        await offlineDb.items.bulkPut(copies);
        await offlineDb.itemDocs.bulkPut(docs);
      });
    }
    const tempIds = copies.map((c) => c.id);
    const opId = await queueOperation({ collection: 'items', operation: 'copy', recordId: ids[0] ?? '', workspaceId, data: { ids, target, tempIds }, hlc });
    return { opId, tempIds };
  });
}

/**
 * Takes back a copy's local effect: the queued copy (when `opId` names it: Undo before the queue reached it), the edits
 * queued against its temporary copies, and the temporary copies with their documents.
 */
export function dropUnsentCopy(workspaceId: string, { opId, tempIds }: CopyHandle): Promise<void> {
  return runExclusive(async () => {
    const temps = new Set(tempIds);
    await offlineDb.transaction('rw', offlineDb.syncQueue, offlineDb.items, offlineDb.itemDocs, async () => {
      await offlineDb.syncQueue.where('workspaceId').equals(workspaceId).filter((queued) => queued.id === opId || temps.has(queued.recordId)).delete();
      await offlineDb.items.bulkDelete(tempIds);
      await offlineDb.itemDocs.bulkDelete(tempIds);
    });
  });
}

/** A row the device does not keep, as a local record (the server's answer replaces it and drops it again when it is outside the sync set). */
function asOfflineItem(item: Item | undefined, hlc: ReturnType<typeof tick>): OfflineItem | undefined {
  if (!item) return undefined;
  return { ...item, deleted: '', _syncStatus: 'pending', _hlc: hlc, _fieldHLCs: createFieldHLCs({}, getCrdtFields(item.type), hlc), _base: undefined };
}

/** Turns a page folder back into its index page locally (the page takes the folder's place) and queues the demote. Returns the page's id ('' when the device lacks it). */
export function recordLocalDemote(workspaceId: string, folderId: string): Promise<string> {
  return runExclusive(async () => {
    const hlc = tick();
    const folder = await getLocalItem(folderId);
    const page = folder?.index ? await getLocalItem(folder.index) : undefined;
    if (folder && page) {
      await offlineDb.items.put({
        ...page,
        parent: folder.parent,
        path: folder.path,
        _syncStatus: 'pending',
        _hlc: hlc,
        _fieldHLCs: updateFieldHLCs(page._fieldHLCs, ['parent'], hlc),
      });
      await deleteLocalItem(folderId);
    }
    const pageId = page?.id ?? '';
    await queueOperation({ collection: 'items', operation: 'demote', recordId: folderId, workspaceId, data: { ids: [folderId], related: pageId ? [pageId] : [] }, hlc });
    return pageId;
  });
}

/**
 * Brings back, locally, an item (and what was below it) that this device trashed and the trash has not replayed yet. An item
 * trashed elsewhere comes back as its own row (`held`, from the trash list) until the restore replays. Returns the ids restored.
 */
export function recordLocalRestore(workspaceId: string, id: string, held?: Item): Promise<string[]> {
  return runExclusive(async () => {
    const hlc = tick();
    const marker = `/${id}/`;
    const trashed = await offlineDb.items.where('workspace').equals(workspaceId).filter((i) => i._syncStatus === 'deleted' && (i.id === id || i.path.includes(marker))).toArray();
    const fromList = trashed.length === 0 && !(await getLocalItem(id)) ? asOfflineItem(held, hlc) : undefined;
    if (fromList) trashed.push(fromList);
    for (const item of trashed) await offlineDb.items.put({ ...item, _syncStatus: 'pending', _hlc: hlc });
    await queueOperation({ collection: 'items', operation: 'restore', recordId: id, workspaceId, data: { ids: [id] }, hlc });
    return trashed.map((i) => i.id);
  });
}
