/**
 * @file docSync.ts
 * @description Pushes the document of a page, whiteboard or base: a block, element or keyed patch of what the server lacks, after merging
 * in what other devices changed in the meantime.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/syncOperations.ts (syncPageWithBlockMerge, pushPageChangesDirectly,
 * mergeAndPushPageChanges)
 *
 * Pages send block patches (`PATCH /api/items/{id}/patch`), whiteboards element patches (`.../elements`), bases keyed patches (`.../basedoc`). Metadata is not
 * part of either; it goes through a record update. A task list's document travels with its fields (see syncOperations).
 * Used by: sync operations.
 */
import { docMergeOf, type DocMerge } from '@/items/registry';
import { fetchItem, fetchItemDoc, patchBaseDoc, patchElements, patchPage, type ElementsPatchRequest, type PagePatchRequest } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import { devLog } from '@/lib/config';
import {
  applyTableMetaToContent,
  applyTableRowToContent,
  deleteTableRowFromContent,
  extractChangedBlocks,
  hasBlockChanges,
  parseGranularKey,
  type ChangedBlocks,
} from '../blockDiff';
import { mergePageContent, parseBlocksMap } from '../blockMerge';
import { tick } from '../crdt';
import { getLocalDoc, saveLocalDoc, type OfflineDoc, type OfflineItem } from '../offlineDb';
import { applyBaseDocPatch, extractBaseDocChanges, hasBaseDocChanges, mergeBaseDocs } from '../baseDocMerge';
import { applyElementPatch, extractChangedElements, hasElementChanges, mergeWhiteboardDocs } from '../whiteboardMerge';
import { docsEqual, mergeServerDoc } from './docMerge';
import type { SyncEventEmitter } from './events';
import { applyServerItem, noteMergedVersion } from './serverResult';
import { parseServerTime, runExclusive, statusOf } from './utils';

/** What a document push needs to report to the caller. */
export interface DocPushContext {
  emitter: SyncEventEmitter;
  opId: string;
}

function toPagePatch(changes: ChangedBlocks): PagePatchRequest {
  return {
    blocks: { ...changes.blocks, ...(changes.tableRowChanges ?? {}), ...(changes.tableMetaChanges ?? {}) },
    deleted: [...changes.deleted, ...(changes.deletedTableRows ?? [])],
    blockOrders: Object.keys(changes.orderOnlyChanges).length > 0 ? changes.orderOnlyChanges : undefined,
  };
}

/**
 * The sync base after sending `changes`: the old base with exactly those changes applied. The whole current document is
 * not used, since the user may have kept typing while the request was in flight.
 */
function applyBlockChangesToBase(base: string | null, changes: ChangedBlocks, current: string | null): string {
  const content: Record<string, unknown> = { ...parseBlocksMap(base) };
  for (const [blockId, block] of Object.entries(changes.blocks)) content[blockId] = block;

  for (const [key, row] of Object.entries(changes.tableRowChanges ?? {})) {
    const parsed = parseGranularKey(key);
    if (parsed?.type === 'row' && parsed.rowId) applyTableRowToContent(content, parsed.tableId, parsed.rowId, row, current);
  }
  for (const [key, meta] of Object.entries(changes.tableMetaChanges ?? {})) {
    const parsed = parseGranularKey(key);
    if (parsed?.type === 'meta') applyTableMetaToContent(content, parsed.tableId, meta, current);
  }
  for (const key of changes.deletedTableRows ?? []) {
    const parsed = parseGranularKey(key);
    if (parsed?.type === 'row' && parsed.rowId) deleteTableRowFromContent(content, parsed.tableId, parsed.rowId);
  }
  for (const [blockId, order] of Object.entries(changes.orderOnlyChanges)) {
    const block = content[blockId];
    if (block && typeof block === 'object') {
      const typed = block as { meta?: { order?: number } };
      typed.meta = { ...typed.meta, order };
    }
  }
  for (const blockId of changes.deleted) delete content[blockId];
  return JSON.stringify(content);
}

/** The documents this module pushes as differences: pages (blocks) and whiteboards (elements). */
type PartMerge = Extract<DocMerge, 'blocks' | 'elements' | 'keyed'>;

/**
 * Sends the difference between `base` and `current`, naming the server version it was made against (`version`, 0 when the
 * device only built the document from patches): the server refuses with 409 when the item has moved on since, which
 * `syncDocument` answers by merging the current document first. Returns the server's item and the new base, or null when
 * there was nothing to send.
 */
async function pushDifference(
  kind: PartMerge,
  id: string,
  base: string | null,
  current: string | null,
  version: number,
): Promise<{ item: Item; base: string } | null> {
  if (kind === 'blocks') {
    const changes = extractChangedBlocks(base, current);
    if (!hasBlockChanges(changes)) return null;
    devLog(`[SyncEngine] Page ${id} - patching ${Object.keys(changes.blocks).length} blocks, ${changes.deleted.length} deleted`);
    const item = await patchPage(id, { ...toPagePatch(changes), base: version || undefined });
    return { item, base: applyBlockChangesToBase(base, changes, current) };
  }
  if (kind === 'keyed') {
    const changes = extractBaseDocChanges(base, current);
    if (!hasBaseDocChanges(changes)) return null;
    devLog(`[SyncEngine] Base ${id} - patching ${Object.keys(changes.fields ?? {}).length} fields, ${Object.keys(changes.views ?? {}).length} views`);
    const item = await patchBaseDoc(id, { ...changes, base: version || undefined });
    return { item, base: applyBaseDocPatch(base, changes) };
  }
  const changes = extractChangedElements(base, current);
  if (!hasElementChanges(changes)) return null;
  const patch: ElementsPatchRequest = {
    elements: changes.elements,
    deleted: changes.deleted.length > 0 ? changes.deleted : undefined,
    appState: changes.appState,
    files: changes.files,
  };
  devLog(`[SyncEngine] Whiteboard ${id} - patching ${Object.keys(changes.elements).length} elements`);
  const item = await patchElements(id, { ...patch, base: version || undefined });
  return { item, base: applyElementPatch(base, patch) };
}

/** After a push: remember what the server now holds, without losing edits made while the request ran. */
function recordSent(id: string, base: string, item: Item): Promise<void> {
  return runExclusive(async () => {
    const row = await getLocalDoc(id);
    if (!row) return;
    // The version just written is the one this device now holds; its realtime echo is recognised by that version.
    await saveLocalDoc({ ...row, lastSyncedDoc: base, fetchedAt: parseServerTime(item.updated) });
  });
}

/**
 * Pushes the document of a page, whiteboard or base. When nobody else changed the item since the device last loaded it, the
 * difference to the last synced document is sent directly; otherwise the server's document is fetched and merged first.
 */
export async function syncDocument(item: OfflineItem, row: OfflineDoc, ctx: DocPushContext): Promise<void> {
  const kind = docMergeOf(item.type);
  if (kind !== 'blocks' && kind !== 'elements' && kind !== 'keyed') return;
  // A 409 says another device's change landed between the freshness check and the push: take the item's document, merge it
  // into the device's and send again. A few rounds are plenty; the queue retries later if the item keeps moving.
  let current = row;
  for (let attempt = 0, forceFetch = false; ; attempt++) {
    try {
      await pushDocument(kind, item, current, ctx, forceFetch);
      return;
    } catch (err) {
      if (kind === 'keyed' && statusOf(err) === 403) {
        await discardRefusedBaseDoc(item, ctx);
        return;
      }
      if (statusOf(err) !== 409 || attempt >= MAX_STALE_ROUNDS) throw err;
      devLog(`[SyncEngine] ${item.id} - changed on the server since the base version; merging and sending again`);
      forceFetch = true;
      current = (await getLocalDoc(item.id)) ?? current;
    }
  }
}

/** How often a push that finds the item changed again is merged and repeated before the queue backs off. */
const MAX_STALE_ROUNDS = 3;

/**
 * A base document change the server refused (a locked view): retrying cannot help, and keeping it would block every later
 * push, so the device takes the server's document back and says so.
 */
async function discardRefusedBaseDoc(item: OfflineItem, ctx: DocPushContext): Promise<void> {
  const full = await fetchItemDoc(item.id);
  if (full) {
    await runExclusive(async () => {
      const row = await getLocalDoc(item.id);
      if (row) await saveLocalDoc({ ...row, doc: full.doc, lastSyncedDoc: full.doc, fetchedAt: parseServerTime(full.item.updated) });
    });
    ctx.emitter.emit({ type: 'doc-changed', data: { id: item.id } });
  }
  ctx.emitter.emit({ type: 'sync-error', data: { operation: 'update', message: 'A view is locked, so the change was not saved.', recordId: item.id } });
}

async function pushDocument(kind: PartMerge, item: OfflineItem, row: OfflineDoc, ctx: DocPushContext, forceFetch: boolean): Promise<void> {
  const remote = await fetchItem(item.id);
  if (remote && (forceFetch || parseServerTime(remote.updated) > row.fetchedAt)) {
    const full = await fetchItemDoc(item.id);
    if (full) {
      await mergeAndPush(kind, item, row, full.doc, full.item, ctx);
      return;
    }
  }

  const pushed = await pushDifference(kind, item.id, row.lastSyncedDoc, row.doc, row.fetchedAt);
  if (!pushed) {
    devLog(`[SyncEngine] ${item.id} - no document changes to sync`);
    return;
  }
  await recordSent(item.id, pushed.base, pushed.item);
  await applyServerItem(pushed.item, ctx.emitter, ctx.opId);
}

/** Merges the server's document into the device's, pushes what the server still lacks, and keeps the merged document. */
async function mergeAndPush(
  kind: PartMerge,
  item: OfflineItem,
  row: OfflineDoc,
  serverDoc: string | null,
  serverItem: Item,
  ctx: DocPushContext,
): Promise<void> {
  const merge = mergeServerDoc({
    type: item.type,
    id: item.id,
    workspace: item.workspace,
    row,
    serverDoc,
    serverUpdated: serverItem.updated,
    hlc: tick(),
    fetchedAt: parseServerTime(serverItem.updated),
  });

  noteMergedVersion(item.id, serverItem.updated);
  let finalRow = merge.row;
  let latest: Item = serverItem;
  if (merge.pending) {
    const pushed = await pushDifference(kind, item.id, serverDoc, merge.row.doc, parseServerTime(serverItem.updated));
    if (pushed) {
      latest = pushed.item;
      finalRow = { ...merge.row, lastSyncedDoc: merge.row.doc, fetchedAt: parseServerTime(pushed.item.updated) };
    }
  }

  const stored = await runExclusive(async () => {
    // The user may have kept typing while the merge ran; their newer edits are laid over the merged document.
    const current = await getLocalDoc(item.id);
    const next = current && !docsEqual(current.doc, row.doc) ? layerConcurrentEdits(kind, current, finalRow) : finalRow;
    await saveLocalDoc(next);
    return next;
  });
  if (!docsEqual(stored.doc, row.doc)) ctx.emitter.emit({ type: 'doc-changed', data: { id: item.id } });
  await applyServerItem(latest, ctx.emitter, ctx.opId);
}

/** Merges edits made during a sync (`current`) into the freshly merged row; the newer timestamps win. */
function layerConcurrentEdits(kind: PartMerge, current: OfflineDoc, merged: OfflineDoc): OfflineDoc {
  if (kind === 'blocks') {
    const result = mergePageContent(current.doc, merged.doc, current.blockHLCs, merged.blockHLCs, current.deletedBlocks, merged.deletedBlocks);
    return { ...merged, doc: result.mergedContent, blockHLCs: result.mergedBlockHLCs, deletedBlocks: result.mergedDeletedBlocks };
  }
  if (kind === 'keyed') return { ...merged, doc: mergeBaseDocs(current.doc, merged.doc, merged.lastSyncedDoc).merged };
  return { ...merged, doc: mergeWhiteboardDocs(current.doc, merged.doc, merged.lastSyncedDoc).merged };
}
