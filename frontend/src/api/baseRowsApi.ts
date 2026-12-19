/**
 * @file baseRowsApi.ts
 * @description The row endpoints of a base: paged queries by keyset cursor (and a bounded offset for a jump), counts, aggregates, rows by id, the changed-since window sync reads, and the batch write.
 * Used by: the row sync (`sync/bases`) and the base stores.
 *
 * Contracts are in docs/api/bases.md. Rows come back with `hlc` only from the sync endpoints (`changes`, the
 * batch response, `rows?hlc=1`); a query leaves the clocks out.
 */
import { pb } from './client';
import type { BaseRow, CellValue, FilterNode, SortSpec } from '@/items/bases/types';

/** A row as the server sends it (no workspace or base: the URL names the base). */
export interface ServerRow {
  id: string;
  order: string;
  parentRow: string;
  data: Record<string, CellValue> | null;
  calc: Record<string, CellValue> | null;
  hlc?: Record<string, string> | null;
  seq: number;
  created: string;
  updated: string;
  createdBy: string;
  updatedBy: string;
  deleted: string;
}

export interface RowQuery {
  viewId?: string;
  filter?: FilterNode;
  sorts?: SortSpec[];
  search?: string;
  /** The cursor of the previous page (`next`). */
  after?: unknown[];
  /** Skips this many rows of the order: the jump of a window into a large base (ignored with `after`). */
  offset?: number;
  limit?: number;
  /** `''` for top-level rows, a row id for its children, absent for all. */
  parent?: string;
  /** The viewer's local date, for relative date filters. */
  today?: string;
  trashed?: boolean;
  hlc?: boolean;
  /** Reads a base with sub-rows depth-first (siblings in their manual order) and leaves out the sub-rows of the `collapsed` rows (at most 200); a flat base answers as without it. */
  tree?: boolean;
  collapsed?: string[];
}

export interface RowPage {
  rows: ServerRow[];
  next: unknown[] | null;
  rowsEpoch: string;
}

/** One write of a batch. Cells carry the clock of the write. */
export type RowOp =
  | { op: 'create'; id: string; order: string; parentRow?: string; cells: Record<string, { v: CellValue; hlc: string }>; opId?: string }
  | { op: 'set'; id: string; cells: Record<string, { v: CellValue; hlc: string }>; opId?: string }
  | { op: 'move'; id: string; order?: string; parentRow?: string; hlc: string; opId?: string }
  | { op: 'delete'; id: string; hlc: string; opId?: string }
  | { op: 'restore'; id: string; opId?: string };

export interface BatchResponse {
  rows: ServerRow[];
  rejected: { index: number; opId?: string; error: string }[];
  rowsEpoch: string;
  rowCount: number;
  warning?: string;
}

export interface ChangesPage {
  rows: ServerRow[];
  /** `[updated, id]` to continue from, or empty when the window is complete. */
  next: string[];
  rowsEpoch: string;
  now: string;
}

const base = (id: string) => `/api/bases/${encodeURIComponent(id)}`;

/** A server row as a local row of a base. */
export function toBaseRow(row: ServerRow, workspace: string, baseId: string): BaseRow {
  return {
    id: row.id,
    base: baseId,
    workspace,
    order: row.order,
    parentRow: row.parentRow,
    data: row.data ?? {},
    calc: row.calc ?? {},
    hlc: row.hlc ?? {},
    seq: row.seq,
    created: row.created,
    updated: row.updated,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    deleted: row.deleted,
  };
}

/** A page of rows by the view's settings (or the body's). */
export async function queryRows(baseId: string, query: RowQuery): Promise<RowPage> {
  const res = await pb.send<{ rows: ServerRow[]; next: unknown[] | null; rowsEpoch: string }>(`${base(baseId)}/query`, { method: 'POST', body: query });
  return { rows: res.rows, next: res.next && res.next.length > 0 ? res.next : null, rowsEpoch: res.rowsEpoch };
}

/** How many rows match, capped at 100,001. */
export async function countRows(baseId: string, query: RowQuery): Promise<{ count: number; capped: boolean }> {
  return pb.send<{ count: number; capped: boolean }>(`${base(baseId)}/count`, { method: 'POST', body: query });
}

/** Rows by id (at most 200), with their clocks. */
export async function fetchRowsById(baseId: string, ids: string[]): Promise<ServerRow[]> {
  const res = await pb.send<{ rows: ServerRow[] }>(`${base(baseId)}/rows?hlc=1&ids=${ids.map(encodeURIComponent).join(',')}`, { method: 'GET' });
  return res.rows;
}

/** Rows changed after `(since, after)`, trashed ones included, with their clocks. */
export async function fetchRowChanges(baseId: string, since: string, after: string, limit = 500): Promise<ChangesPage> {
  const q = new URLSearchParams({ since, after, limit: String(limit) });
  return pb.send<ChangesPage>(`${base(baseId)}/rows/changes?${q.toString()}`, { method: 'GET' });
}

/** Applies up to 1,000 operations; the response lists the rows as stored, so the caller converges on the winners. */
export async function sendRowBatch(baseId: string, ops: RowOp[]): Promise<BatchResponse> {
  return pb.send<BatchResponse>(`${base(baseId)}/rows/batch`, { method: 'POST', body: { ops } });
}

export interface AggregateGroupBy {
  field: string;
  /** For dates: day, week (starting Monday), month, quarter or year. */
  bucket?: string;
}

export interface AggregateMeasure {
  agg: string;
  field?: string;
}

export interface AggregateRequest {
  viewId?: string;
  filter?: FilterNode;
  search?: string;
  groupBy?: AggregateGroupBy[];
  measures?: AggregateMeasure[];
  /** `key` (default) or `value` (by the first measure). */
  sort?: 'key' | 'value';
  dir?: 'asc' | 'desc';
  limit?: number;
  today?: string;
  /** Scatter charts: ask for rows as points (at most 2,000) instead of groups. */
  points?: { x: string; y: string; group?: string; size?: string };
  /** Past the limit, fold the remaining keys of each group-by into an "Other" group instead of dropping them (one or two group-bys; the second keeps `seriesLimit` keys, 20 by default). */
  other?: boolean;
  seriesLimit?: number;
}

/** One group: its key per group-by entry (`null` for the empty group), the row count and the measures. */
export interface AggregateGroup {
  key: (string | number | null)[];
  count: number;
  values: number[];
  /** Marks the key positions that stand for the folded keys ("Other"; their key is null). */
  other?: boolean[];
}

export interface AggregateResult {
  groups: AggregateGroup[];
  /** True when more than the limit of groups exist. */
  truncated: boolean;
  rowsEpoch: string;
  /** `[x, y, group key or null, size or null]` per row, when the request asked for points. */
  points?: (string | number | null)[][];
}

/** Groups the rows that match and measures each group (chart data, group headers). At most 200 groups. */
export async function aggregateRows(baseId: string, request: AggregateRequest): Promise<AggregateResult> {
  return pb.send<AggregateResult>(`${base(baseId)}/aggregate`, { method: 'POST', body: request });
}

/** One row or column dimension of a pivot: a field, its date bucket, how many keys show before "Other", their order. */
export interface PivotDimRequest {
  field: string;
  bucket?: string;
  limit?: number;
  sort?: 'key' | 'total';
  dir?: 'asc' | 'desc';
}

export interface PivotRequest {
  rows: PivotDimRequest[];
  cols: PivotDimRequest[];
  measures: AggregateMeasure[];
  viewId?: string;
  filter?: FilterNode;
  search?: string;
  totals?: { rows: boolean; cols: boolean; grand: boolean; subtotals: boolean };
  today?: string;
}

/** A key of a pivot dimension: its value (null for "no value"), a label for ids, and `other` for the folded keys. */
export interface PivotKey {
  value: string | number | null;
  label?: string;
  other?: boolean;
}

export interface PivotDimResult {
  field: string;
  bucket?: string;
  keys: PivotKey[];
  truncated: boolean;
}

/** A total or subtotal: the key indices of its row and column prefixes, a value per measure, its row count. */
export interface PivotTotal {
  row: number[];
  col: number[];
  values: (number | null)[];
  count: number;
}

export interface PivotResult {
  rowDims: PivotDimResult[];
  colDims: PivotDimResult[];
  /** Leaf row and column tuples, as key indices per dimension. */
  rows: number[][];
  cols: number[][];
  /** `values[measure][row][col]`, null where no row falls. */
  values: (number | null)[][][];
  counts: number[][];
  totals: PivotTotal[];
  truncated: { rows: boolean; cols: boolean; cells: boolean };
  rowsEpoch: string;
}

/** A pivot of the rows that match: top keys per dimension with "Other", up to four measures, totals, at most 10,000 cells. */
export async function pivotRows(baseId: string, request: PivotRequest): Promise<PivotResult> {
  return pb.send<PivotResult>(`${base(baseId)}/pivot`, { method: 'POST', body: request });
}

/** Submits a form view: the server checks the answers against the form's questions and creates one row. Rejects with the server's message when an answer is missing or not asked. */
export async function submitForm(baseId: string, viewId: string, cells: Record<string, CellValue>): Promise<ServerRow> {
  const res = await pb.send<{ row: ServerRow }>(`${base(baseId)}/forms/${encodeURIComponent(viewId)}/submit`, { method: 'POST', body: { cells } });
  return res.row;
}

/** One group level of a window: the rows come ordered by its key first (a grid grouped on the server, for a base read in windows). */
export interface WindowGroupBy {
  field: string;
  bucket?: string;
  dir?: 'asc' | 'desc';
}

/** A leaf group of a grouped window, in the window's order: its key per level (`null` for the empty group) and its rows. */
export interface WindowGroup {
  key: (string | number | null)[];
  count: number;
}

export interface WindowQuery extends RowQuery {
  groupBy?: WindowGroupBy[];
  /** Ask for the leaf groups and their counts with the page. */
  groupCounts?: boolean;
}

/** What a page read in tree order says about its rows, one entry per row: the depth among the rows the view shows, and whether shown sub-rows follow it (for a collapsed row: whether it has any to show). */
export interface TreePage {
  depth: number[];
  hasChildren: boolean[];
}

export interface WindowPage extends RowPage {
  /** The leaf groups when the query asked for them; null when it did not, or when there are more than 2,000. */
  groups: WindowGroup[] | null;
  /** Set when the rows came in tree order (a `tree` query on a base with sub-rows). */
  tree: TreePage | null;
}

/** A page of a window of rows: `queryRows` with the group order of a grouped grid and, on request, its group counts, or the tree order of a grid with sub-rows. */
export async function queryRowWindow(baseId: string, query: WindowQuery): Promise<WindowPage> {
  const res = await pb.send<{ rows: ServerRow[]; next: unknown[] | null; rowsEpoch: string; groups?: WindowGroup[]; groupsTruncated?: boolean; tree?: TreePage }>(`${base(baseId)}/query`, { method: 'POST', body: query });
  return { rows: res.rows, next: res.next && res.next.length > 0 ? res.next : null, rowsEpoch: res.rowsEpoch, groups: res.groups && !res.groupsTruncated ? res.groups : null, tree: res.tree ?? null };
}
