/**
 * @file smartApi.ts
 * @description The smart folder endpoints (docs/api/smart.md): evaluate a stored folder or a draft with conditional requests (ETag, 304), counts for many folders in one call, the drop preview, and the "Smart folders" home folder.
 * `pb.send` hides response headers and the status of a 304, so requests pass their own `fetch`, as the listing API does.
 * Used by: the results hook, the sidebar counts, the Drive rows and the drop handler.
 */
import type { Item } from '@/items/types';
import { pb } from './client';
import { toItems } from './itemsApi';

/** A record of a base in a records smart folder: rows of bases are never items. */
export interface SmartRecord {
  id: string;
  base: string;
  baseName: string;
  title: string;
  /** The value of the date field the folder sorts by, when it sorts by one. */
  date?: string;
  updated: string;
}

/** A match: an item (task list files included; the tasks inside a list are found by the views of Tasks). */
export interface SmartRow {
  kind: 'item';
  item: Item;
  why: string;
}

export interface SmartPage {
  rows: SmartRow[];
  /** The records of a records smart folder (`show: ["row"]`): their own list, never rows of items. */
  records: SmartRecord[];
  nextCursor: string;
  /** Only on the first page. */
  total: number | null;
  totalCapped: boolean;
  plan: 'indexed' | 'ordered-scan' | 'scan' | 'rows';
  partial: boolean;
}

/** What to ask about: a stored smart folder, or a draft document. */
export type SmartQuestion = { id: string } | { doc: unknown };

export type SmartPageResponse = { notModified: true; etag: string } | { notModified: false; etag: string; page: SmartPage };

interface RawRow {
  kind: 'item' | 'row';
  record?: SmartRecord;
  item?: Record<string, unknown>;
  why?: string;
}

async function send<T>(path: string, body: unknown, etag?: string, signal?: AbortSignal): Promise<{ status: number; etag: string; data: T }> {
  let status = 0;
  let responseTag = '';
  const data = await pb.send<T>(path, {
    method: 'POST',
    body,
    headers: etag ? { 'If-None-Match': etag } : {},
    cache: 'no-store',
    ...(signal ? { signal } : {}),
    fetch: async (url, config) => {
      const result = await fetch(url, config);
      status = result.status;
      responseTag = result.headers.get('ETag') ?? '';
      return result;
    },
  });
  return { status, etag: responseTag, data };
}

/** One page of matches. With the `etag` of a copy the caller holds, an unchanged answer is `notModified`. */
export async function evaluateSmart(workspace: string, question: SmartQuestion, options: { cursor?: string; limit?: number; etag?: string; signal?: AbortSignal } = {}): Promise<SmartPageResponse> {
  const { status, etag, data } = await send<{
    rows?: RawRow[];
    nextCursor?: string;
    total?: number;
    totalCapped?: boolean;
    plan?: SmartPage['plan'];
    partial?: boolean;
  }>('/api/smart/evaluate', { workspace, ...question, cursor: options.cursor ?? '', limit: options.limit ?? 50 }, options.etag, options.signal);
  if (status === 304) return { notModified: true, etag: options.etag ?? etag };
  const rows: SmartRow[] = [];
  const records: SmartRecord[] = [];
  for (const raw of data.rows ?? []) {
    if (raw.kind === 'row' && raw.record) records.push(raw.record);
    else if (raw.kind === 'item' && raw.item) {
      const [item] = toItems([raw.item]);
      if (item) rows.push({ kind: 'item', item, why: raw.why ?? '' });
    }
  }
  return {
    notModified: false,
    etag,
    page: { rows, records, nextCursor: data.nextCursor ?? '', total: data.total ?? null, totalCapped: data.totalCapped === true, plan: data.plan ?? 'indexed', partial: data.partial === true },
  };
}

export interface SmartCountEntry {
  /** A stored smart folder's id, or a built-in's key with its document. */
  key: string;
  doc?: unknown;
}

export interface SmartCount {
  total: number;
  capped: boolean;
}

export type SmartCountsResponse = { notModified: true; etag: string } | { notModified: false; etag: string; counts: Record<string, SmartCount | null> };

export interface DropAction {
  field: 'tag' | 'starred';
  tag?: string;
  phrase: string;
}

export interface DropPreview {
  actions: DropAction[];
  skipped: Array<{ field: string; reason: string }>;
  sentence: string;
  refused: boolean;
}

/** The counts of up to 30 smart folders in one round trip. A count the server could not finish in time is null: ask again. */
export async function fetchSmartCounts(workspace: string, entries: SmartCountEntry[], etag?: string): Promise<SmartCountsResponse> {
  const items = entries.map((e) => (e.doc === undefined ? { id: e.key } : { key: e.key, doc: e.doc }));
  const { status, etag: tag, data } = await send<{ counts?: Record<string, SmartCount | null> }>('/api/smart/counts', { workspace, items }, etag);
  if (status === 304) return { notModified: true, etag: etag ?? tag };
  return { notModified: false, etag: tag, counts: data.counts ?? {} };
}

/** What dropping items onto a smart folder would do. */
export async function previewSmartDrop(workspace: string, question: SmartQuestion, itemIds: string[]): Promise<DropPreview> {
  return pb.send<DropPreview>('/api/smart/drop-preview', { method: 'POST', body: { workspace, ...question, itemIds } });
}

/** The "Smart folders" folder where new smart folders go, created on first use. */
export async function fetchSmartHome(workspace: string): Promise<string> {
  const response = await pb.send<{ id: string }>('/api/smart/home', { method: 'POST', body: { workspace } });
  return response.id;
}
