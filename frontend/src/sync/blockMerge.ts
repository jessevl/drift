/**
 * @file blockMerge.ts
 * @description Block-level merging of page documents: concurrent edits to different blocks (and different table rows)
 * of one page both survive; for the same block the newer HLC wins and deletions are tombstones.
 * Ported from planneer@a73f6b2:frontend/src/lib/crdt.ts (the Yoopta block section)
 *
 * A page document is a JSON object that maps block ids to blocks. Table blocks also address their parts with the
 * granular keys `<table>:row:<row>` and `<table>:meta`. Documents travel through the engine as JSON strings; the API layer converts at its boundary.
 * Used by: the sync engine (data loader, remote handlers, sync operations).
 */
import { isHLCGreater, maxHLC, type HLCTimestamp } from './crdt';

/** A page block, as far as merging cares. */
export interface PageBlock {
  id: string;
  type: string;
  meta?: { order?: number; depth?: number };
  value: unknown[];
}

interface TableRow {
  id?: string;
}

interface TableElement {
  id?: string;
  type?: string;
  props?: unknown;
  children?: TableRow[];
}

const EPOCH: HLCTimestamp = { ts: 0, counter: 0, node: '' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep equality for plain JSON values; property order does not matter. */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, i) => deepEqual(value, b[i]));
  }
  const aObj = a as Record<string, unknown>;
  const bObj = b as Record<string, unknown>;
  const aKeys = Object.keys(aObj);
  if (aKeys.length !== Object.keys(bObj).length) return false;
  return aKeys.every((key) => key in bObj && deepEqual(aObj[key], bObj[key]));
}

/** True for a granular table key (row or meta). */
export const isGranularKey = (key: string): boolean => key.includes(':row:') || key.endsWith(':meta');

/** True for an AdvancedTable block. */
export function isAdvancedTableBlock(block: unknown): block is PageBlock {
  return isRecord(block) && block.type === 'AdvancedTable' && Array.isArray(block.value);
}

/** True for a real block; false for document metadata such as `__rowLayout`. */
function isBlock(value: unknown): value is PageBlock {
  return isRecord(value) && typeof value.type === 'string' && typeof value.id === 'string';
}

/** The table element of an AdvancedTable block. */
export function tableElementOf(block: PageBlock): TableElement | null {
  const first = block.value[0];
  return isRecord(first) && first.type === 'table' ? (first as TableElement) : null;
}

/** Parses a document string into its block map, returning {} for null or invalid input. */
export function parseBlocksMap(content: string | null | undefined): Record<string, unknown> {
  if (!content) return {};
  try {
    const parsed: unknown = JSON.parse(content);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function extractTableRows(block: PageBlock): Record<string, unknown> {
  const rows: Record<string, unknown> = {};
  for (const row of tableElementOf(block)?.children ?? []) {
    if (row.id) rows[row.id] = row;
  }
  return rows;
}

function extractTableMetadata(block: PageBlock): unknown {
  return tableElementOf(block)?.props ?? null;
}

interface TableMergeResult {
  mergedBlock: PageBlock;
  updatedBlockHLCs: Record<string, HLCTimestamp>;
  updatedDeletedBlocks: Record<string, HLCTimestamp>;
  hadLocalChanges: boolean;
}

/** Merges two AdvancedTable blocks row by row. */
function mergeTableBlocksRowLevel(
  localBlock: PageBlock,
  remoteBlock: PageBlock,
  localBlockHLCs: Record<string, HLCTimestamp>,
  remoteBlockHLCs: Record<string, HLCTimestamp>,
  localDeletedBlocks: Record<string, HLCTimestamp>,
  remoteDeletedBlocks: Record<string, HLCTimestamp>,
  localAll: Record<string, unknown>,
  remoteAll: Record<string, unknown>,
): TableMergeResult {
  const blockId = localBlock.id;
  const localRows = extractTableRows(localBlock);
  const remoteRows = extractTableRows(remoteBlock);
  let localMeta = extractTableMetadata(localBlock);
  let remoteMeta = extractTableMetadata(remoteBlock);

  // Granular keys at the top level of the document carry newer row and meta data.
  const rowKeyPrefix = `${blockId}:row:`;
  const metaKey = `${blockId}:meta`;
  for (const [key, value] of Object.entries(localAll)) {
    if (key.startsWith(rowKeyPrefix)) localRows[key.slice(rowKeyPrefix.length)] = value;
    else if (key === metaKey) localMeta = value;
  }
  for (const [key, value] of Object.entries(remoteAll)) {
    if (key.startsWith(rowKeyPrefix)) remoteRows[key.slice(rowKeyPrefix.length)] = value;
    else if (key === metaKey) remoteMeta = value;
  }

  const mergedRows: Record<string, unknown> = {};
  const updatedBlockHLCs: Record<string, HLCTimestamp> = {};
  const updatedDeletedBlocks: Record<string, HLCTimestamp> = {};
  let hadLocalChanges = false;
  const rowKey = (rowId: string) => `${blockId}:row:${rowId}`;

  // Row tombstones: keep the newer deletion of each row.
  for (const [key, hlc] of Object.entries(remoteDeletedBlocks)) {
    if (!key.startsWith(rowKeyPrefix)) continue;
    const localDeleteHLC = localDeletedBlocks[key];
    updatedDeletedBlocks[key] = !localDeleteHLC || isHLCGreater(hlc, localDeleteHLC) ? hlc : localDeleteHLC;
  }
  for (const [key, hlc] of Object.entries(localDeletedBlocks)) {
    if (key.startsWith(rowKeyPrefix) && !updatedDeletedBlocks[key]) updatedDeletedBlocks[key] = hlc;
  }

  // Table metadata (props): the newer one wins.
  const localMetaHLC = localBlockHLCs[metaKey];
  const remoteMetaHLC = remoteBlockHLCs[metaKey];
  let mergedMeta: unknown;
  if (!localMetaHLC || (remoteMetaHLC && isHLCGreater(remoteMetaHLC, localMetaHLC))) {
    mergedMeta = remoteMeta;
    if (remoteMetaHLC) updatedBlockHLCs[metaKey] = remoteMetaHLC;
  } else {
    mergedMeta = localMeta;
    updatedBlockHLCs[metaKey] = localMetaHLC;
    if (remoteMetaHLC && isHLCGreater(localMetaHLC, remoteMetaHLC)) hadLocalChanges = true;
  }

  const allRowIds = new Set([...Object.keys(localRows), ...Object.keys(remoteRows)]);
  for (const rowId of allRowIds) {
    const key = rowKey(rowId);
    const deleteHLC = updatedDeletedBlocks[key];
    const localRow = localRows[rowId];
    const remoteRow = remoteRows[rowId];
    const localHLC = localBlockHLCs[key];
    const remoteHLC = remoteBlockHLCs[key];

    if (deleteHLC) {
      const editHLC = localHLC && remoteHLC ? maxHLC(localHLC, remoteHLC) : (localHLC ?? remoteHLC);
      if (editHLC && isHLCGreater(deleteHLC, editHLC)) continue; // the row stays deleted
      delete updatedDeletedBlocks[key]; // an edit newer than the deletion revives the row
    }

    if (localRow !== undefined && remoteRow === undefined) {
      mergedRows[rowId] = localRow;
      if (localHLC) {
        updatedBlockHLCs[key] = localHLC;
        hadLocalChanges = true;
      }
    } else if (remoteRow !== undefined && localRow === undefined) {
      mergedRows[rowId] = remoteRow;
      if (remoteHLC) updatedBlockHLCs[key] = remoteHLC;
    } else if (localRow !== undefined && remoteRow !== undefined) {
      if (!localHLC || (remoteHLC && isHLCGreater(remoteHLC, localHLC))) {
        mergedRows[rowId] = remoteRow;
        if (remoteHLC) updatedBlockHLCs[key] = remoteHLC;
      } else {
        mergedRows[rowId] = localRow;
        updatedBlockHLCs[key] = localHLC;
        if (remoteHLC && isHLCGreater(localHLC, remoteHLC)) hadLocalChanges = true;
      }
    }
  }

  // Row order follows the side whose metadata won; rows only the other side has come last.
  const useLocalOrder = Boolean(localMetaHLC && (!remoteMetaHLC || isHLCGreater(localMetaHLC, remoteMetaHLC)));
  const finalRowOrder = [...Object.keys(useLocalOrder ? localRows : remoteRows)];
  const seen = new Set(finalRowOrder);
  for (const rowId of Object.keys(mergedRows)) {
    if (!seen.has(rowId)) finalRowOrder.push(rowId);
  }
  const orderedRows = finalRowOrder.filter((rowId) => mergedRows[rowId] !== undefined).map((rowId) => mergedRows[rowId]);

  const sourceElement = tableElementOf(useLocalOrder ? localBlock : remoteBlock);
  const mergedBlock: PageBlock = {
    id: blockId,
    type: 'AdvancedTable',
    meta: localBlock.meta,
    value: [{ id: sourceElement?.id ?? 'table', type: 'table', props: mergedMeta, children: orderedRows }],
  };

  return { mergedBlock, updatedBlockHLCs, updatedDeletedBlocks, hadLocalChanges };
}

/** Copies the row-level HLCs (`<block>:...`) of a table block into the merged HLCs. */
function copyTableHLCs(blockId: string, source: Record<string, HLCTimestamp>, target: Record<string, HLCTimestamp>): void {
  const prefix = `${blockId}:`;
  for (const [key, hlc] of Object.entries(source)) {
    if (key.startsWith(prefix)) target[key] = hlc;
  }
}

/**
 * Merges a page document at block level. Edits to different blocks from different devices both survive.
 * `hadLocalChanges` tells whether any local block won, that is, whether the merged result still has to be pushed.
 */
export function mergePageContent(
  localContent: string | null,
  remoteContent: string | null,
  localBlockHLCs: Record<string, HLCTimestamp>,
  remoteBlockHLCs: Record<string, HLCTimestamp>,
  localDeletedBlocks: Record<string, HLCTimestamp>,
  remoteDeletedBlocks: Record<string, HLCTimestamp>,
): {
  mergedContent: string;
  mergedBlockHLCs: Record<string, HLCTimestamp>;
  mergedDeletedBlocks: Record<string, HLCTimestamp>;
  hadLocalChanges: boolean;
} {
  const local = parseBlocksMap(localContent);
  const remote = parseBlocksMap(remoteContent);
  const merged: Record<string, unknown> = {};
  const mergedBlockHLCs: Record<string, HLCTimestamp> = {};
  const mergedDeletedBlocks: Record<string, HLCTimestamp> = { ...localDeletedBlocks };
  let hadLocalChanges = false;

  // Tombstones: keep the newest deletion of each block.
  for (const [blockId, remoteDeleteHLC] of Object.entries(remoteDeletedBlocks)) {
    const localDeleteHLC = localDeletedBlocks[blockId];
    if (!localDeleteHLC || isHLCGreater(remoteDeleteHLC, localDeleteHLC)) mergedDeletedBlocks[blockId] = remoteDeleteHLC;
  }

  const allBlockIds = new Set([
    ...Object.keys(local).filter((id) => !isGranularKey(id)),
    ...Object.keys(remote).filter((id) => !isGranularKey(id)),
  ]);

  for (const blockId of allBlockIds) {
    const deleteHLC = mergedDeletedBlocks[blockId];
    const localBlock = local[blockId];
    const remoteBlock = remote[blockId];
    const localHLC = localBlockHLCs[blockId];
    const remoteHLC = remoteBlockHLCs[blockId];

    if (deleteHLC) {
      const editHLC = localHLC && remoteHLC ? maxHLC(localHLC, remoteHLC) : (localHLC ?? remoteHLC);
      if (editHLC && isHLCGreater(deleteHLC, editHLC)) continue; // the deletion is newer than any edit
      delete mergedDeletedBlocks[blockId];
    }

    if (localBlock !== undefined && remoteBlock === undefined) {
      merged[blockId] = localBlock;
      if (localHLC) {
        mergedBlockHLCs[blockId] = localHLC;
        hadLocalChanges = true;
      }
      if (isAdvancedTableBlock(localBlock)) copyTableHLCs(blockId, localBlockHLCs, mergedBlockHLCs);
    } else if (remoteBlock !== undefined && localBlock === undefined) {
      merged[blockId] = remoteBlock;
      if (remoteHLC) mergedBlockHLCs[blockId] = remoteHLC;
      if (isAdvancedTableBlock(remoteBlock)) copyTableHLCs(blockId, remoteBlockHLCs, mergedBlockHLCs);
    } else if (localBlock !== undefined && remoteBlock !== undefined) {
      if (isAdvancedTableBlock(localBlock) && isAdvancedTableBlock(remoteBlock)) {
        const table = mergeTableBlocksRowLevel(
          localBlock,
          remoteBlock,
          localBlockHLCs,
          remoteBlockHLCs,
          localDeletedBlocks,
          remoteDeletedBlocks,
          local,
          remote,
        );
        merged[blockId] = table.mergedBlock;
        Object.assign(mergedBlockHLCs, table.updatedBlockHLCs);
        Object.assign(mergedDeletedBlocks, table.updatedDeletedBlocks);
        mergedBlockHLCs[blockId] = maxHLC(localHLC ?? EPOCH, remoteHLC ?? EPOCH);
        if (table.hadLocalChanges) hadLocalChanges = true;
      } else if (!localHLC || (remoteHLC && isHLCGreater(remoteHLC, localHLC))) {
        merged[blockId] = remoteBlock;
        if (remoteHLC) mergedBlockHLCs[blockId] = remoteHLC;
      } else {
        merged[blockId] = localBlock;
        mergedBlockHLCs[blockId] = localHLC;
        if (remoteHLC && isHLCGreater(localHLC, remoteHLC)) hadLocalChanges = true;
      }
    }
  }

  // Blocks come out sorted by order; document metadata (`__rowLayout`) is kept by key.
  const blocks: PageBlock[] = [];
  const metadata: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(merged)) {
    if (isBlock(value)) blocks.push(value);
    else metadata[key] = value;
  }
  blocks.sort((a, b) => (a.meta?.order ?? 0) - (b.meta?.order ?? 0));
  const finalContent: Record<string, unknown> = {};
  for (const block of blocks) finalContent[block.id] = block;
  Object.assign(finalContent, metadata);

  return { mergedContent: JSON.stringify(finalContent), mergedBlockHLCs, mergedDeletedBlocks, hadLocalChanges };
}

/** Which blocks differ between two versions of a document. */
export function detectChangedBlocks(
  oldContent: string | null,
  newContent: string | null,
): { added: string[]; modified: string[]; deleted: string[] } {
  const oldBlocks = parseBlocksMap(oldContent);
  const newBlocks = parseBlocksMap(newContent);
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  for (const id of Object.keys(newBlocks)) {
    if (!(id in oldBlocks)) added.push(id);
    else if (!deepEqual(oldBlocks[id], newBlocks[id])) modified.push(id);
  }
  for (const id of Object.keys(oldBlocks)) {
    if (!(id in newBlocks)) deleted.push(id);
  }
  return { added, modified, deleted };
}
