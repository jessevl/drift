/**
 * @file baseTransferApi.ts
 * @description The import (add or update by a key, dry run), recent imports, undo-import, export, row-history and create-page endpoints of a base (steps 31f and 31g).
 * Used by: the import wizard, the export menu, the row history tab and the page cell.
 *
 * Imports go as NDJSON (one `{data}` object per line) in batches; every batch of one import carries the same `batch`
 * id, and the last says `final` so the server rebuilds links once. Downloads use a form post to a hidden frame, so the
 * browser's own download UI streams them (the token travels in the body, like the item downloads).
 */
import { pb } from './client';
import type { CellValue } from '@/items/bases/types';

const base = (id: string) => `/api/bases/${encodeURIComponent(id)}`;

export interface ImportBatchResult {
  /** Rows added. */
  rows: number;
  /** Rows an update changed, and rows it matched that already held the same values. */
  updated: number;
  unchanged: number;
  /** Rows whose key repeated within the request (the last one counts). */
  duplicates: number;
  dropped: number;
  errors: string[];
  batch: string;
  /** With `ids`: the row each sent row became or updated, in order. */
  ids?: string[];
}

export interface ImportBatchOptions {
  /** Update the rows whose `key` field matches instead of adding them. */
  upsertKey?: string;
  /** Count what would happen; write nothing. */
  dryRun?: boolean;
  /** Return the id of each row. */
  ids?: boolean;
}

/** Sends rows (cells keyed by field id, kept text under `~<fieldId>`) as one request. */
export async function sendImportBatch(baseId: string, batch: string, rows: Record<string, CellValue>[], final: boolean, options: ImportBatchOptions = {}): Promise<ImportBatchResult> {
  const body = rows.map((data) => JSON.stringify({ data })).join('\n') + '\n';
  const params = new URLSearchParams({ batch });
  if (final) params.set('final', '1');
  if (options.upsertKey) {
    params.set('mode', 'upsert');
    params.set('key', options.upsertKey);
  }
  if (options.dryRun) params.set('dryRun', '1');
  if (options.ids) params.set('ids', '1');
  return pb.send<ImportBatchResult>(`${base(baseId)}/import?${params.toString()}`, {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/x-ndjson' },
  });
}

/** What an undo did, and what the import had added to the schema (as `describeImport` sent it), for the client to remove. */
export interface UndoImportResult {
  undone: number;
  restored: number;
  added: unknown;
  createdBase: boolean;
}

/** Takes an import back: its rows go to the trash and the values it replaced come back. */
export async function undoImport(baseId: string, batch: string): Promise<UndoImportResult> {
  return pb.send<UndoImportResult>(`${base(baseId)}/import/undo?batch=${encodeURIComponent(batch)}`, { method: 'POST' });
}

/** Tells the server what an import is: the file's name, what it added to the schema, whether it made the base. */
export async function describeImport(baseId: string, batch: string, info: { name: string; added: unknown; createdBase: boolean }): Promise<void> {
  await pb.send(`${base(baseId)}/imports/${encodeURIComponent(batch)}`, { method: 'PUT', body: info });
}

/** One import of a base, for "Recent imports". */
export interface ImportRecord {
  batch: string;
  actor: string;
  created: string;
  name: string;
  mode: 'add' | 'upsert';
  key: string;
  /** Rows it added that are still live. */
  rows: number;
  updated: number;
  unchanged: number;
  added: unknown;
  createdBase: boolean;
  /** When it was undone, or empty. */
  undone: string;
}

/** The last imports of a base, newest first. */
export async function listImports(baseId: string): Promise<ImportRecord[]> {
  const res = await pb.send<{ imports: ImportRecord[] }>(`${base(baseId)}/imports`, { method: 'GET' });
  return res.imports;
}

export type ExportFormat = 'csv' | 'tsv' | 'json';

export interface ExportRequest {
  format: ExportFormat;
  /** Apply this view's filter, sorts and visible fields. */
  viewId?: string;
  /** Stored values (option ids) instead of what the grid shows. */
  raw?: boolean;
  today?: string;
}

const FRAME_NAME = 'drift-download-frame';

/** Starts the download of an export through the browser's download UI. */
export function downloadExport(baseId: string, request: ExportRequest): void {
  if (!document.querySelector(`iframe[name="${FRAME_NAME}"]`)) {
    const frame = document.createElement('iframe');
    frame.name = FRAME_NAME;
    frame.hidden = true;
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    document.body.append(frame);
  }
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = `${base(baseId)}/export`;
  form.target = FRAME_NAME;
  form.hidden = true;
  const fields: Record<string, string> = { format: request.format, token: pb.authStore.token };
  if (request.viewId) fields.view = request.viewId;
  if (request.raw) fields.values = 'raw';
  if (request.today) fields.today = request.today;
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
  form.remove();
}

export interface HistoryEvent {
  id: string;
  created: string;
  actor: string;
  /** A field id, `_restored` when a trashed row came back, or `_comment` for a comment (`after` is `{comment, text}`). */
  field: string;
  before: CellValue;
  after: CellValue;
}

/** The last changes of a row, newest first. */
export async function fetchRowHistory(baseId: string, rowId: string): Promise<HistoryEvent[]> {
  const res = await pb.send<{ events: HistoryEvent[] }>(`${base(baseId)}/rows/${encodeURIComponent(rowId)}/history`, { method: 'GET' });
  return res.events;
}

/** Makes the `.dpage` of a row for a page field; the caller then writes the id into the cell. */
export async function createRowPage(baseId: string, rowId: string, fieldId: string): Promise<{ id: string; name: string }> {
  const res = await pb.send<{ page: { id: string; name: string } }>(`${base(baseId)}/rows/${encodeURIComponent(rowId)}/page`, { method: 'POST', body: { field: fieldId } });
  return res.page;
}
