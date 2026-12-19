/**
 * @file convertTable.ts
 * @description "Convert to database" and "Open as database": makes a `.dbase` from a table beside the page, sends its rows, and follows undo and redo after Convert swapped the table for an embed of the base: undo puts the table back and moves the new base to the trash; redo brings it back.
 *
 * The base is made through the normal create path (the document goes with it) and the rows go to the import endpoint in
 * chunks of 1,000, so a 5,000-row table is five requests. Rows need a connection; the action says so when offline.
 * Used by: page-editor's table block (the swap itself is there: blocks/table/convert).
 */
import { sendImportBatch } from '@/api/baseTransferApi';
import { folderBesidePage } from '@/items/pageFolders';
import { baseName } from '@/items/registry';
import type { Item } from '@/items/types';
import type { CellValue } from '@/items/bases/types';
import type { TableConversion } from '@/lib/table/tableToBase';
import { useItemsStore } from '@/stores/itemsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { syncEngine } from '@/sync/engine';

/** Rows per request. */
export const CONVERT_CHUNK_ROWS = 1000;

/** The height an embedded base gets when the table's own height is not known. */
const DEFAULT_EMBED_HEIGHT = 360;
const MIN_EMBED_HEIGHT = 200;
const MAX_EMBED_HEIGHT = 640;

/** Sends rows in chunks, the last one marked final (the server builds links once). */
export async function sendRowsInChunks(
  rows: Record<string, CellValue>[],
  send: (chunk: Record<string, CellValue>[], final: boolean) => Promise<void>,
  size = CONVERT_CHUNK_ROWS,
): Promise<number> {
  let chunks = 0;
  for (let start = 0; start < rows.length; start += size) {
    await send(rows.slice(start, start + size), start + size >= rows.length);
    chunks += 1;
  }
  return chunks;
}

function newBatchId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

/** The embed height that matches the table: its height on screen, within sensible bounds. */
export function embedHeightFor(tablePixels: number): number {
  if (!Number.isFinite(tablePixels) || tablePixels <= 0) return DEFAULT_EMBED_HEIGHT;
  return Math.round(Math.min(MAX_EMBED_HEIGHT, Math.max(MIN_EMBED_HEIGHT, tablePixels)));
}

/** Makes the base beside the page and sends the rows. Returns the item. */
export async function createBaseFromTable(pageId: string, conversion: TableConversion): Promise<Item> {
  const { byId } = useItemsStore.getState();
  const page = byId[pageId];
  const parent = folderBesidePage(byId, pageId);
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  if (!page || parent === null || !workspace) throw new Error('Could not find the page to put the database next to');

  const item = await useItemsStore.getState().createItem({ type: 'base', name: `${baseName(page)} table`, parent, doc: conversion.doc });
  // The server must have the schema before the rows, which it validates against.
  await syncEngine.processQueue(workspace);
  const batch = newBatchId();
  await sendRowsInChunks(conversion.rows, async (chunk, final) => {
    await sendImportBatch(item.id, batch, chunk, final);
  });
  return item;
}

/** A stored block, as far as following a conversion cares. */
export interface BlockLike {
  type?: unknown;
  value?: unknown;
}

/** What the page holds now: is the base embedded, and is the table element back. */
function inspect(blocks: Iterable<BlockLike>, tableId: string, baseId: string): { embedded: boolean; table: boolean } {
  let embedded = false;
  let table = false;
  for (const block of blocks) {
    const first: unknown = Array.isArray(block.value) ? block.value[0] : undefined;
    const element = typeof first === 'object' && first !== null ? (first as { id?: unknown; props?: { itemId?: unknown } }) : {};
    if (block.type === 'ItemEmbed' && element.props?.itemId === baseId) embedded = true;
    if (element.id === tableId) table = true;
  }
  return { embedded, table };
}

/** How long undo and redo are followed after a conversion. */
const WATCH_MS = 30 * 60 * 1000;

/**
 * Follows undo and redo of a conversion for half an hour: when the table comes back the base goes to the trash, and when the embed
 * comes back the base is restored. `subscribe` calls back after each change of the page and returns the stop; `read` gives its blocks.
 */
export function watchConversion(subscribe: (onChange: () => void) => () => void, read: () => Iterable<BlockLike>, tableId: string, baseId: string): () => void {
  let trashed = false;
  const onChange = () => {
    const { embedded, table } = inspect(read(), tableId, baseId);
    const items = useItemsStore.getState();
    if (!trashed && table && !embedded) {
      trashed = true;
      void items.trashItem(baseId);
    } else if (trashed && embedded && !table) {
      trashed = false;
      void items.restoreItem(baseId);
    }
  };
  const unsubscribe = subscribe(onChange);
  const stop = () => {
    clearTimeout(timer);
    unsubscribe();
  };
  const timer = setTimeout(stop, WATCH_MS);
  return stop;
}
