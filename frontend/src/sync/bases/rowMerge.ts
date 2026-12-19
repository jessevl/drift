/**
 * @file rowMerge.ts
 * @description Merging a row from the server into the copy on this device: per cell, the higher hybrid logical clock wins, so two devices editing different cells of one row both survive and the same cell resolves identically everywhere.
 * Used by: the base row sync (changes, batch responses, realtime fetches).
 *
 * This is the `mergeRecords` of `crdt.ts` for rows: the tracked fields are the keys of `data`, stamped in `hlc`. The
 * row's position (`order`, `parentRow`) has the clock `_order`, and a delete the clock `_del`: a delete older than the
 * newest edit loses ("the edit wins"), an edit newer than the delete brings the row back. Clocks are the zero-padded
 * strings of `serializeHLC`, so plain string comparison is the clock comparison. Mirrors backend/internal/bases/batch.go.
 */
import type { OfflineBaseRow } from '../offlineDb';
import type { BaseRow } from '@/items/bases/types';

/** The clock keys that are not cells. */
export const ORDER_CLOCK = '_order';
export const DELETE_CLOCK = '_del';

/** The newest clock among a row's cells (ignoring position and delete). */
export function newestCellClock(hlc: Record<string, string>): string {
  let newest = '';
  for (const [key, clock] of Object.entries(hlc)) if (key !== ORDER_CLOCK && key !== DELETE_CLOCK && clock > newest) newest = clock;
  return newest;
}

/**
 * Merges the server's row into the local one. `localPending` says whether local changes are still waiting to upload:
 * then a local edit newer than the server's delete keeps the row alive until the server has answered.
 */
export function mergeRow(local: OfflineBaseRow | undefined, server: BaseRow, localPending: boolean): OfflineBaseRow {
  if (!local) return { ...server, _pending: false };

  const data: Record<string, unknown> = {};
  const hlc: Record<string, string> = {};
  const keys = new Set([...Object.keys(server.hlc), ...Object.keys(local.hlc), ...Object.keys(server.data), ...Object.keys(local.data)]);
  for (const key of keys) {
    if (key === ORDER_CLOCK || key === DELETE_CLOCK) continue;
    const s = server.hlc[key] ?? '';
    const l = local.hlc[key] ?? '';
    const takeLocal = l > s; // equal clocks hold the same write
    const source = takeLocal ? local : server;
    const clock = takeLocal ? l : s;
    if (clock !== '') hlc[key] = clock;
    if (key in source.data && source.data[key] !== null && source.data[key] !== undefined) data[key] = source.data[key];
  }

  const serverOrder = server.hlc[ORDER_CLOCK] ?? '';
  const localOrder = local.hlc[ORDER_CLOCK] ?? '';
  const useLocalOrder = localOrder > serverOrder;
  if (useLocalOrder) hlc[ORDER_CLOCK] = localOrder;
  else if (serverOrder !== '') hlc[ORDER_CLOCK] = serverOrder;

  const del = server.hlc[DELETE_CLOCK] ?? local.hlc[DELETE_CLOCK] ?? '';
  if (del !== '') hlc[DELETE_CLOCK] = (server.hlc[DELETE_CLOCK] ?? '') > (local.hlc[DELETE_CLOCK] ?? '') ? (server.hlc[DELETE_CLOCK] ?? '') : (local.hlc[DELETE_CLOCK] ?? '');

  // The server decides whether the row is deleted, except that an unconfirmed local edit newer than its delete wins.
  let deleted = server.deleted;
  if (deleted !== '' && localPending && newestCellClock(local.hlc) > (server.hlc[DELETE_CLOCK] ?? '')) deleted = '';

  return {
    ...server,
    data,
    hlc,
    order: useLocalOrder ? local.order : server.order,
    parentRow: useLocalOrder ? local.parentRow : server.parentRow,
    deleted,
    _pending: localPending,
    _seen: local._seen,
  };
}
