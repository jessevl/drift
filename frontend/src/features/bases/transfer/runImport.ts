/**
 * @file runImport.ts
 * @description Runs an import plan: merges the fields and options it adds into the live document (never replacing it with the plan's snapshot, so a schema edit made meanwhile stays), tells the server what the import is (file, additions, whether it made the base), then pulls planned rows from the worker chunk by chunk and sends them as NDJSON batches under one batch id, adding or updating by a key. Also the dry run of an update, and the undo that takes an import back whole.
 * Used by: the import wizard, Recent imports (About this base) and the linked import.
 *
 * Rows go straight to the server, not through the offline queue: an import of 100,000 rows would otherwise write 100,000
 * operations into IndexedDB first. It needs a connection; the other devices and the open grid pick the rows up from the
 * realtime event the server sends. The main thread holds one chunk of rows at a time.
 */
import { describeImport, sendImportBatch, undoImport } from '@/api/baseTransferApi';
import type { BaseDoc, FieldDef, SelectOption } from '@/items/bases/types';
import { useBaseDocStore } from '@/stores/baseDocStore';
import { useItemsStore } from '@/stores/itemsStore';
import { syncEngine } from '@/sync/engine';
import { deleteField } from '../docOps';
import { mergeAdditions, MAX_ISSUES, type DocAdditions, type PlanSchema, type RowIssue } from './convert';
import type { ImportClient } from './importClient';

/** Rows per request. */
export const IMPORT_BATCH_ROWS = 2000;

export interface ImportOutcome {
  batch: string;
  imported: number;
  updated: number;
  unchanged: number;
  duplicates: number;
  /** Cells the server refused. */
  dropped: number;
  serverErrors: string[];
  issues: RowIssue[];
  issueCount: number;
  blankRows: number;
  /** With `wantIds`: the row id of each table row that was sent. */
  ids: Map<number, string>;
}

export interface RunRequest {
  client: ImportClient;
  /** The sheet the session planned (its key). */
  sheet: string;
  schema: PlanSchema;
  name: string;
  /** The import made the base: its document already holds the schema, and undo deletes the base. */
  createdBase: boolean;
  /** Update the rows whose value of this field matches. */
  upsertKey?: string;
  wantIds?: boolean;
  onProgress: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export function newBatchId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

const emptyOutcome = (batch: string): ImportOutcome => ({ batch, imported: 0, updated: 0, unchanged: 0, duplicates: 0, dropped: 0, serverErrors: [], issues: [], issueCount: 0, blankRows: 0, ids: new Map() });

/** Saves the import's additions into the live document and waits until the server has them (it validates rows against them). */
export async function saveSchema(baseId: string, workspace: string, added: DocAdditions): Promise<void> {
  if (added.fields.length > 0 || Object.keys(added.options).length > 0) {
    await useBaseDocStore.getState().update(baseId, (doc) => mergeAdditions(doc, added));
  }
  await syncEngine.processQueue(workspace);
}

/** Sends the planned rows. `onProgress` gets the table rows handled so far. */
export async function runImport(baseId: string, workspace: string, request: RunRequest): Promise<ImportOutcome> {
  const { client, sheet, schema, signal } = request;
  if (!request.createdBase) await saveSchema(baseId, workspace, schema.added);
  else await syncEngine.processQueue(workspace);

  const batch = newBatchId();
  const outcome = emptyOutcome(batch);
  await describeImport(baseId, batch, { name: request.name, added: schema.added, createdBase: request.createdBase });
  let written = false;
  let finalSent = false;
  try {
    for (let from = 0; ; ) {
      if (signal?.aborted) break;
      const chunk = await client.call('rows', [sheet, from, IMPORT_BATCH_ROWS]);
      outcome.issueCount += chunk.issueCount;
      outcome.blankRows += chunk.blankRows;
      for (const issue of chunk.issues) if (outcome.issues.length < MAX_ISSUES) outcome.issues.push(issue);
      const final = chunk.next >= chunk.total;
      if (chunk.rows.length > 0 || (final && written)) {
        const res = await sendImportBatch(baseId, batch, chunk.rows, final, { upsertKey: request.upsertKey, ids: request.wantIds });
        written = true;
        finalSent = final;
        outcome.imported += res.rows;
        outcome.updated += res.updated;
        outcome.unchanged += res.unchanged;
        outcome.duplicates += res.duplicates;
        outcome.dropped += res.dropped;
        outcome.serverErrors.push(...res.errors);
        res.ids?.forEach((id, i) => {
          const source = chunk.sources[i];
          if (source !== undefined) outcome.ids.set(source, id);
        });
      }
      request.onProgress(chunk.next, chunk.total);
      if (final) break;
      from = chunk.next;
    }
  } catch (error) {
    // A failed import takes back the rows it wrote, so a retry does not add them twice.
    if (written) await undoImport(baseId, batch).catch(() => undefined);
    throw error;
  }
  if (written && !finalSent) {
    // A stopped import leaves nothing half-done behind it: the rows written so far finish their links, then stay undoable.
    await sendImportBatch(baseId, batch, [], true, { upsertKey: request.upsertKey });
  }
  return outcome;
}

export interface UpsertPreview {
  created: number;
  updated: number;
  unchanged: number;
}

/** Counts what an update by `upsertKey` would do, without writing (the server's dry run). */
export async function previewUpsert(baseId: string, client: ImportClient, sheet: string, upsertKey: string, signal?: AbortSignal): Promise<UpsertPreview> {
  const batch = newBatchId();
  const out: UpsertPreview = { created: 0, updated: 0, unchanged: 0 };
  for (let from = 0; ; ) {
    if (signal?.aborted) break;
    const chunk = await client.call('rows', [sheet, from, IMPORT_BATCH_ROWS]);
    if (chunk.rows.length > 0) {
      const res = await sendImportBatch(baseId, batch, chunk.rows, false, { upsertKey, dryRun: true });
      out.created += res.rows;
      out.updated += res.updated;
      out.unchanged += res.unchanged;
    }
    if (chunk.next >= chunk.total) break;
    from = chunk.next;
  }
  return out;
}

/** Reads the additions the server kept for an import (what `describeImport` sent), or null when they are not that shape. */
export function additionsFrom(value: unknown): DocAdditions | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as { fields?: unknown; options?: unknown };
  if (!Array.isArray(v.fields) || typeof v.options !== 'object' || v.options === null) return null;
  const fields = v.fields.filter((f): f is FieldDef => typeof f === 'object' && f !== null && typeof (f as FieldDef).id === 'string');
  const options: Record<string, SelectOption[]> = {};
  for (const [id, list] of Object.entries(v.options as Record<string, unknown>)) {
    if (Array.isArray(list)) options[id] = list.filter((o): o is SelectOption => typeof o === 'object' && o !== null && typeof (o as SelectOption).id === 'string');
  }
  return { fields, options };
}

/** Takes away the fields an import added (as tombstones, like any deleted field) and the options it added to fields that were there. */
export function removeAdditions(doc: BaseDoc, added: DocAdditions): BaseDoc {
  let next = doc;
  for (const field of added.fields) if (next.fields[field.id]) next = deleteField(next, field.id);
  for (const [id, options] of Object.entries(added.options)) {
    const field = next.fields[id];
    if (!field) continue;
    const gone = new Set(options.map((o) => o.id));
    next = { ...next, fields: { ...next.fields, [id]: { ...field, config: { ...field.config, options: (field.config.options ?? []).filter((o) => !gone.has(o.id)) } } } };
  }
  return next;
}

/** Undoes an import whole: rows to the trash, replaced values back, added fields and options removed, a base it made deleted. */
export async function undoWholeImport(baseId: string, batch: string): Promise<{ undone: number; restored: number; baseDeleted: boolean }> {
  const res = await undoImport(baseId, batch);
  if (res.createdBase) {
    await useItemsStore.getState().trashItem(baseId);
    return { undone: res.undone, restored: res.restored, baseDeleted: true };
  }
  const added = additionsFrom(res.added);
  if (added) await useBaseDocStore.getState().update(baseId, (doc) => removeAdditions(doc, added));
  return { undone: res.undone, restored: res.restored, baseDeleted: false };
}
