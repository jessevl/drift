/**
 * @file pivotModel.ts
 * @description Turns a `/pivot` answer into what the pivot table draws: the column headers (one level per column field, a level of value names when there are several values), the columns (leaf, subtotal, total, one per value), the lines (row groups with their subtotal, leaf rows, the total row; collapsed groups left out), each cell's value in the chosen "show as" mode (a share of its row, column or the whole, computed here from the totals), its text in the value field's number format, its heat (0 to 1) and the drill-down filter of a cell. Pure functions, so the table, the flat table and the XLSX export never disagree.
 * Used by: the pivot table, the pivot view, the dashboard's pivot block and the pivot's XLSX export.
 */
import type { PivotDimResult, PivotResult } from '@/api/baseRowsApi';
import { formatNumber } from '@/items/bases/format';
import type { BaseDoc, FieldDef, FilterNode } from '@/items/bases/types';
import { keyLabel } from '../charts/chartModel';
import { keyCondition } from '../charts/chartSpec';
import { isDateDim, measureLabel, type PivotSpec } from './pivotSpec';

export interface PivotColumn {
  id: string;
  kind: 'leaf' | 'subtotal' | 'total';
  /** The column key prefix (indices into the column dimensions' keys); all of them for a leaf, none for the total. */
  col: number[];
  measure: number;
}

export interface PivotHeaderCell {
  label: string;
  /** The first column it spans, and how many. */
  start: number;
  span: number;
}

export interface PivotLine {
  id: string;
  kind: 'leaf' | 'subtotal' | 'total';
  row: number[];
  /** One label per row field ('' where the line above already names it). */
  labels: string[];
  /** A row group's key: its subtotal line can collapse it. */
  group?: string;
  collapsed?: boolean;
}

export interface PivotCell {
  /** The measured value (null where no row falls). */
  value: number | null;
  /** The value as shown: the value, or its share (0 to 1) in a "% of" mode. */
  shown: number | null;
  text: string;
  count: number;
  /** 0 (lightest) to 1 (darkest) among the leaf cells of the same value; null without heat. */
  heat: number | null;
}

export interface PivotModel {
  columns: PivotColumn[];
  headers: PivotHeaderCell[][];
  lines: PivotLine[];
  /** The names of the row fields (the corner's labels). */
  rowNames: string[];
  cell: (line: PivotLine, column: PivotColumn) => PivotCell;
  /** The rows behind a cell, or null when a key cannot be written as a filter (an "Other" of dates or lists). */
  drill: (line: PivotLine, column: PivotColumn) => FilterNode | null;
  /** "Rows: Other holds the rest" and the like, for the note under the table. */
  notes: string[];
  empty: boolean;
}

const OTHER = '\u0000other';
const tupleKey = (t: number[]) => t.join(',');

/** The label of a key of a dimension: the server's name for an id, an option, a date bucket, "Other" or "No value". */
export function keyText(doc: BaseDoc, dim: PivotDimResult, index: number): string {
  const key = dim.keys[index];
  if (!key) return '';
  if (key.other) return 'Other';
  if (key.label) return key.label;
  if (key.value === null) return 'No value';
  const field = doc.fields[dim.field];
  if (field?.type === 'checkbox' || field?.config.resultType === 'boolean') return key.value === 1 || key.value === '1' ? 'Checked' : 'Unchecked';
  return keyLabel(field, String(key.value), (dim.bucket as Parameters<typeof keyLabel>[2] | undefined) ?? 'month');
}

/** The id a row group is collapsed by: its first key's value ("Other" has its own). */
export function groupKey(dim: PivotDimResult, index: number): string {
  const key = dim.keys[index];
  return key?.other ? OTHER : JSON.stringify(key?.value ?? null);
}

/** One condition that selects the rows of one key of a dimension; "Other" is "none of the shown keys" where a filter can say it. */
export function dimCondition(doc: BaseDoc, dim: PivotDimResult, index: number): FilterNode | null {
  const field = doc.fields[dim.field];
  const key = dim.keys[index];
  if (!field || !key) return null;
  const list = field.type === 'multiSelect' || field.type === 'relation' || (field.type === 'member' && field.config.multiple === true) || field.config.resultType === 'list';
  const numeric = field.type === 'number' || field.type === 'rating' || field.type === 'progress' || field.type === 'autoNumber' || field.config.resultType === 'number';
  if (key.other) {
    const shown = dim.keys.filter((k) => !k.other && k.value !== null).map((k) => k.value);
    if (list || isDateDim(field) || field.type === 'checkbox') return null;
    if (['select', 'status', 'member', 'createdBy', 'lastEditedBy'].includes(field.type)) return { all: [{ field: field.id, op: 'isNone', value: shown }, { field: field.id, op: 'isNotEmpty' }] };
    return { all: [...shown.map((v) => (numeric ? { field: field.id, op: '!=', value: Number(v) } : { field: field.id, op: 'isNot', value: String(v) })), { field: field.id, op: 'isNotEmpty' }] };
  }
  const value = key.value === null ? '' : String(key.value);
  if (list) return value === '' ? { field: field.id, op: 'isEmpty' } : { field: field.id, op: 'contains', value };
  if (field.config.resultType === 'boolean') return { field: field.id, op: value === '1' ? 'checked' : 'unchecked' };
  if (numeric && value !== '') return { field: field.id, op: '=', value: Number(value) };
  const bucket = (isDateDim(field) ? dim.bucket : undefined) ?? 'month';
  if (isDateDim(field) && field.type !== 'date' && field.type !== 'createdTime' && field.type !== 'lastEditedTime') {
    // A formula's date: the same bucket range as a date field's.
    return keyCondition({ ...field, type: 'date' }, value, bucket as Parameters<typeof keyCondition>[2]);
  }
  return keyCondition(field, value, bucket as Parameters<typeof keyCondition>[2]);
}

/** A value as its measure shows it: counts as whole numbers, percent checked with one decimal, others in the field's number format. */
export function formatMeasure(doc: BaseDoc, spec: PivotSpec, measure: number, v: number): string {
  const m = spec.measures[measure];
  if (!m || m.agg === 'count' || m.agg === 'countUnique') return new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(v);
  if (m.agg === 'percentChecked') return `${Math.round(v * 10) / 10}%`;
  const field: FieldDef | undefined = doc.fields[m.field];
  if (!field || field.type !== 'number') return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(v);
  return formatNumber(v, m.agg === 'average' && field.config.decimals === undefined ? { ...field, config: { ...field.config, decimals: 2 } } : field);
}

export const formatShare = (share: number): string => `${(Math.round(share * 1000) / 10).toLocaleString()}%`;

/** Builds the model of a pivot from the server's answer. */
export function buildPivotModel(doc: BaseDoc, spec: PivotSpec, res: PivotResult): PivotModel {
  const R = res.rowDims.length;
  const C = res.colDims.length;
  const M = spec.measures.length;
  const rowAt = new Map(res.rows.map((r, i) => [tupleKey(r), i]));
  const colAt = new Map(res.cols.map((c, i) => [tupleKey(c), i]));
  const totals = new Map(res.totals.map((t) => [`${tupleKey(t.row)}|${tupleKey(t.col)}`, t]));
  const lookup = (row: number[], col: number[], m: number): { value: number | null; count: number } => {
    if (row.length === R && col.length === C) {
      const r = rowAt.get(tupleKey(row));
      const c = colAt.get(tupleKey(col));
      if (r === undefined || c === undefined) return { value: null, count: 0 };
      return { value: res.values[m]?.[r]?.[c] ?? null, count: res.counts[r]?.[c] ?? 0 };
    }
    const t = totals.get(`${tupleKey(row)}|${tupleKey(col)}`);
    return t ? { value: t.values[m] ?? null, count: t.count } : { value: null, count: 0 };
  };

  // Columns: each leaf column tuple, a subtotal after each outer group, a total at the end; one per value.
  const colSlots: { kind: PivotColumn['kind']; col: number[] }[] = [];
  res.cols.forEach((c, i) => {
    colSlots.push({ kind: 'leaf', col: c });
    const next = res.cols[i + 1];
    if (C > 1 && spec.subtotals && (!next || next[0] !== c[0])) colSlots.push({ kind: 'subtotal', col: c.slice(0, 1) });
  });
  if (C > 0 && spec.totals) colSlots.push({ kind: 'total', col: [] });
  const columns: PivotColumn[] = colSlots.flatMap((s) => spec.measures.map((_, m) => ({ id: `${s.kind}:${tupleKey(s.col)}:${m}`, kind: s.kind, col: s.col, measure: m })));

  // Headers: a level per column field, then the value names when there are several (or no column field).
  const paths = columns.map((col) => {
    const names = res.colDims.map((dim, l) => {
      if (col.kind === 'total') return l === 0 ? 'Total' : '';
      if (l >= col.col.length) return l === col.col.length ? 'Total' : '';
      return keyText(doc, dim, col.col[l] ?? -1);
    });
    return { names, ids: res.colDims.map((_, l) => `${col.kind === 'total' ? 't' : ''}${tupleKey(col.col.slice(0, l + 1))}${l >= col.col.length ? `#${col.kind}` : ''}`), measure: measureLabel(doc, spec.measures[col.measure] ?? { agg: 'count', field: '' }) };
  });
  const headers: PivotHeaderCell[][] = res.colDims.map((_, l) => {
    const level: PivotHeaderCell[] = [];
    paths.forEach((p, i) => {
      const last = level[level.length - 1];
      const prev = paths[i - 1];
      if (last && prev && prev.ids.slice(0, l + 1).join('|') === p.ids.slice(0, l + 1).join('|')) last.span += 1;
      else level.push({ label: p.names[l] ?? '', start: i, span: 1 });
    });
    return level;
  });
  if (M > 1 || C === 0) headers.push(paths.map((p, i) => ({ label: p.measure, start: i, span: 1 })));

  // Lines: a group line (the subtotal) before each outer group when there are subtotals, the leaves, the total.
  const collapsed = new Set(spec.collapsed);
  const lines: PivotLine[] = [];
  const grouped = R > 1 && spec.subtotals;
  res.rows.forEach((r, i) => {
    const prev = res.rows[i - 1];
    const first = !prev || prev[0] !== r[0];
    const dim0 = res.rowDims[0];
    const group = dim0 ? groupKey(dim0, r[0] ?? -1) : '';
    if (grouped && first && dim0) lines.push({ id: `s:${r[0]}`, kind: 'subtotal', row: r.slice(0, 1), labels: [keyText(doc, dim0, r[0] ?? -1), ...res.rowDims.slice(1).map(() => '')], group, collapsed: collapsed.has(group) });
    if (grouped && collapsed.has(group)) return;
    lines.push({ id: `r:${tupleKey(r)}`, kind: 'leaf', row: r, labels: res.rowDims.map((dim, l) => (l === 0 && (grouped || !first) ? '' : keyText(doc, dim, r[l] ?? -1))) });
  });
  if (R === 0) lines.push({ id: 'r:', kind: 'leaf', row: [], labels: [] });
  if (R > 0 && spec.totals) lines.push({ id: 't', kind: 'total', row: [], labels: ['Total', ...res.rowDims.slice(1).map(() => '')] });

  const share = (line: PivotLine, column: PivotColumn, v: number): number | null => {
    const m = column.measure;
    const den = spec.show === 'row' ? lookup(line.row, [], m).value : spec.show === 'col' ? lookup([], column.col, m).value : lookup([], [], m).value;
    return den ? v / den : null;
  };
  const shownOf = (line: PivotLine, column: PivotColumn, v: number | null): number | null => (v === null ? null : spec.show === 'value' ? v : share(line, column, v));

  // Heat runs from the smallest to the biggest leaf cell of each value.
  const range = spec.measures.map(() => ({ min: Infinity, max: -Infinity }));
  if (spec.heat) {
    for (const line of lines) {
      if (line.kind !== 'leaf') continue;
      for (const column of columns) {
        if (column.kind !== 'leaf') continue;
        const s = shownOf(line, column, lookup(line.row, column.col, column.measure).value);
        const span = range[column.measure];
        if (s !== null && span) {
          span.min = Math.min(span.min, s);
          span.max = Math.max(span.max, s);
        }
      }
    }
  }

  const cell = (line: PivotLine, column: PivotColumn): PivotCell => {
    const { value, count } = lookup(line.row, column.col, column.measure);
    const v = count > 0 ? value : null;
    const shown = shownOf(line, column, v);
    const span = range[column.measure];
    const heat = spec.heat && shown !== null && span && span.max >= span.min && line.kind === 'leaf' && column.kind === 'leaf' ? (span.max === span.min ? 0.5 : (shown - span.min) / (span.max - span.min)) : null;
    const text = shown === null ? '' : spec.show === 'value' ? formatMeasure(doc, spec, column.measure, shown) : formatShare(shown);
    return { value: v, shown, text, count, heat };
  };

  const drill = (line: PivotLine, column: PivotColumn): FilterNode | null => {
    const all: FilterNode[] = [];
    const add = (dims: PivotDimResult[], keys: number[]) => {
      for (let l = 0; l < keys.length; l++) {
        const dim = dims[l];
        const c = dim ? dimCondition(doc, dim, keys[l] ?? -1) : null;
        if (!c) return false;
        all.push(c);
      }
      return true;
    };
    return add(res.rowDims, line.row) && add(res.colDims, column.col) ? { all } : null;
  };

  const notes: string[] = [];
  if (res.truncated.rows) notes.push('Rows past the limit are together in Other.');
  if (res.truncated.cols) notes.push('Columns past the limit are together in Other.');
  if (res.truncated.cells) notes.push('Only the first 10,000 cells show; narrow the filter or lower the limits for the rest.');

  return {
    columns,
    headers,
    lines,
    rowNames: res.rowDims.map((d) => doc.fields[d.field]?.name ?? 'Field'),
    cell,
    drill,
    notes,
    empty: res.rows.length === 0 || res.cols.length === 0,
  };
}

/** The title of a cell's drill-down: its row and column labels and the value name. */
export function cellTitle(doc: BaseDoc, spec: PivotSpec, res: PivotResult, line: PivotLine, column: PivotColumn): string {
  const parts = [...line.row.map((k, l) => (res.rowDims[l] ? keyText(doc, res.rowDims[l], k) : '')), ...column.col.map((k, l) => (res.colDims[l] ? keyText(doc, res.colDims[l], k) : ''))].filter((p) => p !== '');
  return parts.length > 0 ? parts.join(' · ') : 'All rows';
}
