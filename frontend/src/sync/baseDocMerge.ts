/**
 * @file baseDocMerge.ts
 * @description Key-level merging of base documents (schema and views) with the rule the server applies to keyed patches:
 * a patch names only the fields and views its sender changed, the same key resolves in arrival order, a deleted field or
 * view never comes back, the two orders keep the sender's order and append every other id, `autoSeq` only grows.
 * Based on backend/internal/patch/basedoc.go
 *
 * Documents travel as JSON strings. A device merges the server's document by laying its own changes since the last sync
 * (a diff against `lastSynced`) onto it with the server's rules, so both end in the same state.
 * Used by: the sync engine (doc sync, doc merge).
 */
import type { BaseDocPatchRequest } from '@/api/itemsApi';
import { deepEqual } from './blockMerge';

type Doc = Record<string, unknown>;
type Keyed = Record<string, unknown>;

/** Document keys that are not "top-level values": the keyed maps, the orders, the tombstone list and the format version. */
const STRUCTURAL = new Set(['fields', 'views', 'fieldOrder', 'viewOrder', 'deletedViews', 'version']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses a base document string; a missing or invalid one is an empty document. */
export function parseBaseDocJson(doc: string | null | undefined): Doc {
  if (!doc) return {};
  try {
    const parsed: unknown = JSON.parse(doc);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

const mapOf = (doc: Doc, key: 'fields' | 'views'): Keyed => (isRecord(doc[key]) ? doc[key] : {});
const listOf = (doc: Doc, key: string): string[] => (Array.isArray(doc[key]) ? doc[key].filter((id): id is string => typeof id === 'string') : []);
const isTombstone = (field: unknown): boolean => isRecord(field) && field.deleted === true;

/** What changed between two versions of a base document, as the body of a keyed patch. */
export function extractBaseDocChanges(oldDoc: string | null, newDoc: string | null): BaseDocPatchRequest {
  const before = parseBaseDocJson(oldDoc);
  const after = parseBaseDocJson(newDoc);
  const patch: BaseDocPatchRequest = {};

  for (const key of ['fields', 'views'] as const) {
    const was = mapOf(before, key);
    const changed: Keyed = {};
    for (const [id, value] of Object.entries(mapOf(after, key))) {
      if (!(id in was) || !deepEqual(was[id], value)) changed[id] = value;
    }
    if (Object.keys(changed).length > 0) patch[key] = changed;
  }
  // A field is never removed from the document (it becomes a tombstone, which is an ordinary change); a view that is gone is deleted.
  const nowViews = mapOf(after, 'views');
  const deletedViews = Object.keys(mapOf(before, 'views')).filter((id) => !(id in nowViews));
  if (deletedViews.length > 0) patch.deletedViews = deletedViews;

  if (!deepEqual(listOf(before, 'fieldOrder'), listOf(after, 'fieldOrder'))) patch.fieldOrder = listOf(after, 'fieldOrder');
  if (!deepEqual(listOf(before, 'viewOrder'), listOf(after, 'viewOrder'))) patch.viewOrder = listOf(after, 'viewOrder');

  const top: Doc = {};
  for (const [key, value] of Object.entries(after)) {
    if (!STRUCTURAL.has(key) && !deepEqual(before[key], value)) top[key] = value;
  }
  if (Object.keys(top).length > 0) patch.top = top;
  return patch;
}

/** True when a keyed patch has anything to send. */
export function hasBaseDocChanges(patch: BaseDocPatchRequest): boolean {
  return Object.keys(patch).length > 0;
}

/** The sender's order, then every other live id in its previous order. */
function mergeOrder(incoming: readonly string[], stored: readonly string[], live: (id: string) => boolean): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of [incoming, stored]) {
    for (const id of list) {
      if (!seen.has(id) && live(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

/** Applies a keyed patch to a base document the way the server does (used to track what the server holds, and to merge). */
export function applyBaseDocPatch(doc: string | null, patch: BaseDocPatchRequest): string {
  const top: Doc = { ...parseBaseDocJson(doc) };
  const fields: Keyed = { ...mapOf(top, 'fields') };
  const views: Keyed = { ...mapOf(top, 'views') };
  const dead = new Set(listOf(top, 'deletedViews'));

  for (const [id, field] of Object.entries(patch.fields ?? {})) {
    if (id in fields && isTombstone(fields[id]) && !isTombstone(field)) continue; // a tombstone is final
    fields[id] = field;
  }
  for (const [id, view] of Object.entries(patch.views ?? {})) {
    if (!dead.has(id)) views[id] = view;
  }
  for (const id of patch.deletedViews ?? []) {
    delete views[id];
    dead.add(id);
  }

  const hasField = (id: string) => id in fields && !isTombstone(fields[id]);
  if ((patch.fieldOrder?.length ?? 0) > 0 || Object.keys(patch.fields ?? {}).length > 0) {
    top.fieldOrder = mergeOrder(patch.fieldOrder ?? [], listOf(top, 'fieldOrder'), hasField);
  }
  if ((patch.viewOrder?.length ?? 0) > 0 || Object.keys(patch.views ?? {}).length > 0 || (patch.deletedViews?.length ?? 0) > 0) {
    top.viewOrder = mergeOrder(patch.viewOrder ?? [], listOf(top, 'viewOrder'), (id) => id in views);
  }

  for (const [key, value] of Object.entries(patch.top ?? {})) {
    if (STRUCTURAL.has(key)) continue;
    if (key === 'autoSeq' && !(typeof value === 'number' && value > (typeof top.autoSeq === 'number' ? top.autoSeq : 0))) continue;
    top[key] = value;
  }

  top.fields = fields;
  top.views = views;
  if (dead.size > 0) top.deletedViews = [...dead].sort();
  if (!('version' in top)) top.version = 1;
  return JSON.stringify(top);
}

/**
 * Merges the server's base document into the device's: the device's changes since the last sync are laid onto the server's
 * document with the server's rules. `hadLocalChanges` tells whether the result still differs from the server's, that is,
 * has to be pushed.
 */
export function mergeBaseDocs(local: string | null, remote: string | null, lastSynced: string | null): { merged: string; hadLocalChanges: boolean } {
  const merged = applyBaseDocPatch(remote, extractBaseDocChanges(lastSynced, local));
  return { merged, hadLocalChanges: !deepEqual(parseBaseDocJson(merged), parseBaseDocJson(remote)) };
}
