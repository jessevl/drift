/**
 * @file blockDiff.ts
 * @description Finds which blocks (and table rows) of a page document changed, and applies table-part changes to
 * a document, so the engine can send small patches instead of whole documents.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/utils.ts (the block diff and table helper sections)
 *
 * Used by: the sync engine (local operations, sync operations, remote handlers).
 */
import { deepEqual, isAdvancedTableBlock, isGranularKey, parseBlocksMap, tableElementOf, type PageBlock } from './blockMerge';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A block's meta without its order: the depth (0 when absent) and the rest, such as an image's `align`. */
function metaBesidesOrder(block: PageBlock): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...block.meta };
  delete rest.order;
  return { ...rest, depth: rest.depth ?? 0 };
}

/** Compares everything of a block except `meta.order`, which is tracked separately. */
function blockContentEquals(a: PageBlock, b: PageBlock): boolean {
  if (a.id !== b.id || a.type !== b.type) return false;
  return deepEqual(metaBesidesOrder(a), metaBesidesOrder(b)) && deepEqual(a.value, b.value);
}

function tableRows(block: PageBlock): Record<string, unknown> {
  const rows: Record<string, unknown> = {};
  for (const row of tableElementOf(block)?.children ?? []) {
    if (row.id) rows[row.id] = row;
  }
  return rows;
}

function tableRowOrder(block: PageBlock): string[] {
  return (tableElementOf(block)?.children ?? []).map((row) => row.id).filter((id): id is string => Boolean(id));
}

function tableMeta(block: PageBlock): unknown {
  return tableElementOf(block)?.props ?? null;
}

/** The changes between two versions of a page document. */
export interface ChangedBlocks {
  /** Added or modified blocks */
  blocks: Record<string, unknown>;
  /** Deleted block ids */
  deleted: string[];
  /** Blocks that only moved: block id to its new `meta.order` */
  orderOnlyChanges: Record<string, number>;
  /** Changed table rows, keyed `<table>:row:<row>` */
  tableRowChanges?: Record<string, unknown>;
  /** Deleted table rows, `<table>:row:<row>` */
  deletedTableRows?: string[];
  /** Changed table props, keyed `<table>:meta` */
  tableMetaChanges?: Record<string, unknown>;
}

function isBlockLike(value: unknown): value is PageBlock {
  return isRecord(value) && typeof value.type === 'string';
}

/**
 * Extracts the blocks added, modified or deleted between two documents. Order-only changes are separated from
 * content changes, and AdvancedTable blocks report row-level changes unless their rows were reordered.
 */
export function extractChangedBlocks(oldContent: string | null, newContent: string | null): ChangedBlocks {
  const oldBlocks = parseBlocksMap(oldContent);
  const newBlocks = parseBlocksMap(newContent);

  const blocks: Record<string, unknown> = {};
  const deleted: string[] = [];
  const orderOnlyChanges: Record<string, number> = {};
  const tableRowChanges: Record<string, unknown> = {};
  const deletedTableRows: string[] = [];
  const tableMetaChanges: Record<string, unknown> = {};

  for (const [id, newBlock] of Object.entries(newBlocks)) {
    if (isGranularKey(id)) continue; // granular keys are handled through their table

    if (!(id in oldBlocks)) {
      if (isAdvancedTableBlock(newBlock)) {
        for (const [rowId, row] of Object.entries(tableRows(newBlock))) tableRowChanges[`${id}:row:${rowId}`] = row;
        tableMetaChanges[`${id}:meta`] = tableMeta(newBlock);
      }
      blocks[id] = newBlock;
      continue;
    }

    const oldBlock = oldBlocks[id];
    if (isAdvancedTableBlock(newBlock) && isAdvancedTableBlock(oldBlock)) {
      const oldOrder = tableRowOrder(oldBlock);
      const newOrder = tableRowOrder(newBlock);
      const rowOrderChanged = oldOrder.length !== newOrder.length || oldOrder.some((rowId, i) => rowId !== newOrder[i]);
      const blockOrderChanged = (oldBlock.meta?.order ?? 0) !== (newBlock.meta?.order ?? 0);

      if (rowOrderChanged) {
        // Sorted rows need the whole block to keep their order.
        blocks[id] = newBlock;
      } else {
        const oldRows = tableRows(oldBlock);
        const newRows = tableRows(newBlock);
        for (const [rowId, row] of Object.entries(newRows)) {
          if (!(rowId in oldRows) || !deepEqual(oldRows[rowId], row)) tableRowChanges[`${id}:row:${rowId}`] = row;
        }
        for (const rowId of Object.keys(oldRows)) {
          if (!(rowId in newRows)) deletedTableRows.push(`${id}:row:${rowId}`);
        }
        if (!deepEqual(tableMeta(oldBlock), tableMeta(newBlock))) tableMetaChanges[`${id}:meta`] = tableMeta(newBlock);
      }
      if (blockOrderChanged) orderOnlyChanges[id] = newBlock.meta?.order ?? 0;
      continue;
    }

    if (!isBlockLike(newBlock)) {
      // Document metadata such as `__rowLayout` is not a block: compare it whole.
      if (!deepEqual(oldBlock, newBlock)) blocks[id] = newBlock;
    } else if (!isBlockLike(oldBlock) || !blockContentEquals(oldBlock, newBlock)) {
      blocks[id] = newBlock;
    } else if ((oldBlock.meta?.order ?? 0) !== (newBlock.meta?.order ?? 0)) {
      orderOnlyChanges[id] = newBlock.meta?.order ?? 0;
    }
  }

  for (const [id, oldBlock] of Object.entries(oldBlocks)) {
    if (id in newBlocks || isGranularKey(id)) continue;
    if (isAdvancedTableBlock(oldBlock)) {
      for (const rowId of Object.keys(tableRows(oldBlock))) deletedTableRows.push(`${id}:row:${rowId}`);
    }
    deleted.push(id);
  }

  const result: ChangedBlocks = { blocks, deleted, orderOnlyChanges };
  if (Object.keys(tableRowChanges).length > 0) result.tableRowChanges = tableRowChanges;
  if (deletedTableRows.length > 0) result.deletedTableRows = deletedTableRows;
  if (Object.keys(tableMetaChanges).length > 0) result.tableMetaChanges = tableMetaChanges;
  return result;
}

/** True when a diff holds anything to send. */
export function hasBlockChanges(changes: ChangedBlocks): boolean {
  return (
    Object.keys(changes.blocks).length > 0 ||
    changes.deleted.length > 0 ||
    Object.keys(changes.orderOnlyChanges).length > 0 ||
    Object.keys(changes.tableRowChanges ?? {}).length > 0 ||
    Object.keys(changes.tableMetaChanges ?? {}).length > 0 ||
    (changes.deletedTableRows ?? []).length > 0
  );
}

/** Parses a granular table key. Returns null for an ordinary block id. */
export function parseGranularKey(key: string): { tableId: string; type: 'row' | 'meta'; rowId?: string } | null {
  if (key.includes(':row:')) {
    const [tableId = '', , rowId] = key.split(':');
    return { tableId, type: 'row', rowId };
  }
  if (key.endsWith(':meta')) return { tableId: key.replace(':meta', ''), type: 'meta' };
  return null;
}

/** Applies a row change to a table block of a document map; a missing table is copied from `fallbackContent`. */
function tableOf(content: Record<string, unknown>, tableId: string, fallbackContent?: string | null): PageBlock | null {
  let block = content[tableId];
  if (block === undefined && fallbackContent) {
    const fallback = parseBlocksMap(fallbackContent)[tableId];
    if (fallback !== undefined) {
      block = JSON.parse(JSON.stringify(fallback)) as unknown;
      content[tableId] = block;
    }
  }
  return isAdvancedTableBlock(block) ? block : null;
}

export function applyTableRowToContent(
  content: Record<string, unknown>,
  tableId: string,
  rowId: string,
  rowData: unknown,
  fallbackContent?: string | null,
): void {
  const table = tableOf(content, tableId, fallbackContent);
  const element = table && tableElementOf(table);
  if (!element) return;
  const children = (element.children ??= []);
  const index = children.findIndex((row) => row.id === rowId);
  if (index >= 0) children[index] = rowData as (typeof children)[number];
  else children.push(rowData as (typeof children)[number]);
}

export function applyTableMetaToContent(
  content: Record<string, unknown>,
  tableId: string,
  metaData: unknown,
  fallbackContent?: string | null,
): void {
  const table = tableOf(content, tableId, fallbackContent);
  const element = table && tableElementOf(table);
  if (element) element.props = metaData;
}

export function deleteTableRowFromContent(content: Record<string, unknown>, tableId: string, rowId: string): void {
  const table = tableOf(content, tableId);
  const element = table && tableElementOf(table);
  if (element?.children) element.children = element.children.filter((row) => row.id !== rowId);
}
