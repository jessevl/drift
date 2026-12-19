/**
 * @file docMerge.ts
 * @description Pure merges of a server document into the device's copy, per item type: pages merge block by block,
 * whiteboards element by element, bases key by key (fields and views), task lists as one last-writer-wins value.
 * Based on planneer@a73f6b2:frontend/src/lib/syncEngine/dataLoader.ts (updatePageWithContent) and syncOperations.ts (mergeAndPushPageChanges)
 *
 * Rules, each with a test:
 * - A server block equal to the one at the last sync did not change there and gets the zero timestamp, so it cannot beat
 *   a newer local edit; blocks the server dropped since the last sync become tombstones, so a deletion elsewhere is not
 *   undone by a device that still has the block.
 * - After a merge the server's document is the new sync base, so the next patch holds exactly what the server lacks.
 * Used by: the data loader, content loader, remote handlers and sync operations.
 */
import { docMergeOf } from '@/items/registry';
import type { ItemType } from '@/generated/itemTypes';
import { extractChangedBlocks, hasBlockChanges } from '../blockDiff';
import { deepEqual, detectChangedBlocks, mergePageContent, parseBlocksMap } from '../blockMerge';
import { isHLCGreater, type HLCTimestamp } from '../crdt';
import { mergeBaseDocs } from '../baseDocMerge';
import { mergeWhiteboardDocs } from '../whiteboardMerge';
import type { OfflineDoc } from '../offlineDb';
import { extractBlockIds, parseServerTime } from './utils';
import { ZERO_HLC } from './itemMerge';

/** Equality of two document strings. Key order differs between the editor and the server, so compare the values. */
export function docsEqual(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  try {
    return deepEqual(JSON.parse(a), JSON.parse(b));
  } catch {
    return false;
  }
}

/** True when the device's document has changes the server has not seen. */
export function isDocPending(row: OfflineDoc | undefined): boolean {
  return Boolean(row && row.doc !== null && !docsEqual(row.doc, row.lastSyncedDoc));
}

function emptyRow(id: string, workspace: string): OfflineDoc {
  return { id, workspace, doc: null, lastSyncedDoc: null, blockHLCs: {}, deletedBlocks: {}, fetchedAt: 0 };
}

/** The server's block timestamps, relative to the document at the last sync. */
function serverBlockStamps(serverDoc: string | null, base: string | null, serverHLC: HLCTimestamp) {
  const server = parseBlocksMap(serverDoc);
  const before = parseBlocksMap(base);
  const stamps: Record<string, HLCTimestamp> = {};
  for (const id of Object.keys(server)) {
    stamps[id] = base !== null && id in before && deepEqual(before[id], server[id]) ? ZERO_HLC : serverHLC;
  }
  const deleted: Record<string, HLCTimestamp> = {};
  if (base !== null) {
    for (const id of Object.keys(before)) {
      if (!(id in server)) deleted[id] = serverHLC;
    }
  }
  return { stamps, deleted };
}

export interface MergedDoc {
  row: OfflineDoc;
  /** True when the merged document still differs from the server's, so it has to be pushed. */
  pending: boolean;
}

export interface MergeDocInput {
  type: ItemType;
  id: string;
  workspace: string;
  /** The device's row, if it has loaded the document before. */
  row: OfflineDoc | undefined;
  /** The server's document as a JSON string. */
  serverDoc: string | null;
  /** The server's `updated` for the item. */
  serverUpdated: string;
  /** A fresh timestamp for blocks that take the server's content. */
  hlc: HLCTimestamp;
  /** When the document was fetched (ms). */
  fetchedAt: number;
  /** The HLC of a task list's local `doc` edit, if there is one. */
  localDocHLC?: HLCTimestamp;
}

function replaceWithServer(input: MergeDocInput): MergedDoc {
  const { row, serverDoc, hlc } = input;
  const blockHLCs: Record<string, HLCTimestamp> = {};
  if (docMergeOf(input.type) === 'blocks') {
    // Blocks the server did not change keep the timestamp the device already had.
    const { added, modified } = detectChangedBlocks(row?.doc ?? null, serverDoc);
    const changed = new Set([...added, ...modified]);
    for (const blockId of extractBlockIds(serverDoc)) blockHLCs[blockId] = changed.has(blockId) ? hlc : (row?.blockHLCs[blockId] ?? hlc);
  }
  return {
    row: { ...(row ?? emptyRow(input.id, input.workspace)), doc: serverDoc, lastSyncedDoc: serverDoc, blockHLCs, deletedBlocks: {}, fetchedAt: input.fetchedAt },
    pending: false,
  };
}

/**
 * Merges the server's document into the device's row. Without local changes the server's document replaces it.
 * Returns the new row and whether local changes remain to be pushed.
 */
export function mergeServerDoc(input: MergeDocInput): MergedDoc {
  const { row, serverDoc, serverUpdated } = input;
  if (!row || row.doc === null || !isDocPending(row)) return replaceWithServer(input);

  const serverHLC: HLCTimestamp = { ts: parseServerTime(serverUpdated), counter: 0, node: 'server' };

  switch (input.type) {
    case 'page': {
      const { stamps, deleted } = serverBlockStamps(serverDoc, row.lastSyncedDoc, serverHLC);
      const merged = mergePageContent(row.doc, serverDoc, row.blockHLCs, stamps, row.deletedBlocks, deleted);
      const pending = hasBlockChanges(extractChangedBlocks(serverDoc, merged.mergedContent));
      return {
        row: {
          ...row,
          doc: merged.mergedContent,
          lastSyncedDoc: serverDoc,
          blockHLCs: merged.mergedBlockHLCs,
          deletedBlocks: merged.mergedDeletedBlocks,
          fetchedAt: input.fetchedAt,
        },
        pending,
      };
    }
    case 'whiteboard': {
      const { merged, hadLocalChanges } = mergeWhiteboardDocs(row.doc, serverDoc, row.lastSyncedDoc);
      return { row: { ...row, doc: merged, lastSyncedDoc: serverDoc, fetchedAt: input.fetchedAt }, pending: hadLocalChanges };
    }
    case 'base': {
      const { merged, hadLocalChanges } = mergeBaseDocs(row.doc, serverDoc, row.lastSyncedDoc);
      return { row: { ...row, doc: merged, lastSyncedDoc: serverDoc, fetchedAt: input.fetchedAt }, pending: hadLocalChanges };
    }
    default: {
      // A task list's document is one value: the newer side wins, and an unchanged server side never does.
      const serverChanged = !docsEqual(serverDoc, row.lastSyncedDoc);
      const localWins = !serverChanged || (input.localDocHLC !== undefined && isHLCGreater(input.localDocHLC, serverHLC));
      if (localWins) return { row: { ...row, lastSyncedDoc: serverDoc, fetchedAt: input.fetchedAt }, pending: !docsEqual(row.doc, serverDoc) };
      return replaceWithServer(input);
    }
  }
}
