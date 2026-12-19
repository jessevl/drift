/**
 * @file dashboardBlocks.ts
 * @description The blocks of a dashboard view as stored in `config.blocks` (chart, pivot, text note, grid-view slice, image), a reader that drops malformed ones, the dashboard's shared filter bar (`config.filter`), and the pure operations behind drag, resize and the keyboard alternatives: reorder, span 1 to 3, height steps S to XL. Pure, so each is unit-tested.
 * Used by: the dashboard view and its block frame.
 */
import { filterCount } from '@/items/bases/evaluate';
import { operatorsFor } from '@/items/bases/filterOps';
import { formatDate, optionsOf } from '@/items/bases/format';
import type { BaseDoc, FilterNode, ViewDef } from '@/items/bases/types';
import type { ChartHeight } from './chartSpec';

export type BlockKind = 'chart' | 'pivot' | 'text' | 'slice' | 'image';
export type Span = 1 | 2 | 3;

export const HEIGHT_STEPS: ChartHeight[] = ['S', 'M', 'L', 'XL'];
/** The body height of a block that is not a chart, per step (charts use the chart heights). */
export const BLOCK_HEIGHTS: Record<ChartHeight, number> = { S: 140, M: 240, L: 340, XL: 460 };
/** The rows a grid slice shows. */
export const SLICE_LIMITS = [5, 10, 20, 50] as const;

export interface DashboardBlock {
  id: string;
  kind: BlockKind;
  /** Columns the block spans, 1 to 3. */
  span: Span;
  /** Height step of pivot, text, slice and image blocks (a chart's height is its spec's `style.height`). */
  height: ChartHeight;
  /** Whether the dashboard's filter bar applies to this block (charts, pivots and slices). */
  useFilter: boolean;
  spec?: unknown;
  text?: string;
  /** Slice: the grid view whose filter, sort and fields it shows, and how many rows. */
  viewId?: string;
  limit?: number;
  /** Image: the file item and its description. */
  itemId?: string;
  alt?: string;
}

const KINDS: BlockKind[] = ['chart', 'pivot', 'text', 'slice', 'image'];

/** Reads the blocks of a dashboard view, dropping malformed ones. */
export function readBlocks(view: ViewDef): DashboardBlock[] {
  const raw = view.config.blocks;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((b): DashboardBlock[] => {
    if (typeof b !== 'object' || b === null) return [];
    const o = b as Record<string, unknown>;
    const kind = KINDS.find((k) => k === o.kind);
    if (typeof o.id !== 'string' || !kind) return [];
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    return [
      {
        id: o.id,
        kind,
        span: o.span === 1 || o.span === 3 ? o.span : 2,
        height: HEIGHT_STEPS.find((h) => h === o.height) ?? 'M',
        useFilter: o.useFilter !== false,
        spec: o.spec,
        text: str(o.text),
        viewId: str(o.viewId),
        limit: SLICE_LIMITS.find((n) => n === o.limit) ?? 10,
        itemId: str(o.itemId),
        alt: str(o.alt),
      },
    ];
  });
}

/** The dashboard's filter bar as stored (a filter tree), or an empty one. */
export function readBarFilter(view: ViewDef): FilterNode {
  const f = view.config.filter;
  return typeof f === 'object' && f !== null ? (f as FilterNode) : { all: [] };
}

/** Moves the block `id` to the place of the block `targetId` (the blocks in between shift by one). */
export function moveTo(blocks: DashboardBlock[], id: string, targetId: string): DashboardBlock[] {
  const from = blocks.findIndex((b) => b.id === id);
  const to = blocks.findIndex((b) => b.id === targetId);
  const moved = blocks[from];
  if (from < 0 || to < 0 || from === to || !moved) return blocks;
  const out = blocks.filter((b) => b.id !== id);
  out.splice(to, 0, moved);
  return out;
}

/** Moves the block one place earlier (-1) or later (+1); unchanged at the ends. */
export function moveBy(blocks: DashboardBlock[], id: string, by: -1 | 1): DashboardBlock[] {
  const i = blocks.findIndex((b) => b.id === id);
  const target = blocks[i + by];
  return target ? moveTo(blocks, id, target.id) : blocks;
}

/** A span moved by `by` columns, kept between 1 and 3. */
export const stepSpan = (span: Span, by: number): Span => Math.min(3, Math.max(1, span + by)) as Span;

/** A height step moved by `by` steps, kept between S and XL. */
export function stepHeight(height: ChartHeight, by: number): ChartHeight {
  const i = Math.min(HEIGHT_STEPS.length - 1, Math.max(0, HEIGHT_STEPS.indexOf(height) + by));
  return HEIGHT_STEPS[i] ?? 'M';
}

/** The span and height a pointer drag ends on: the block's size at the start plus the pointer's travel, snapped to columns and steps. */
export function snapResize(start: { span: Span; height: ChartHeight }, travel: { dx: number; dy: number }, column: number, rowStep: number): { span: Span; height: ChartHeight } {
  return {
    span: stepSpan(start.span, Math.round(travel.dx / Math.max(1, column))),
    height: stepHeight(start.height, Math.round(travel.dy / Math.max(1, rowStep))),
  };
}

/** The conditions the bar shows as chips: the children of the top-level group (a nested group is one chip). */
export function barChips(filter: FilterNode): FilterNode[] {
  return 'all' in filter ? filter.all : 'any' in filter ? filter.any : [filter];
}

/** "Status is Open", "Due between 2026-01-01 and 2026-03-31", or "3 conditions" for a nested group. */
export function chipText(doc: BaseDoc, node: FilterNode): string {
  if (!('field' in node)) return `${filterCount(node)} conditions`;
  const field = doc.fields[node.field];
  if (!field) return 'Unknown field';
  const def = operatorsFor(field, doc).find((o) => o.op === node.op);
  const names = new Map(optionsOf(field).map((o) => [o.id, o.name]));
  const show = (v: unknown): string => {
    if (typeof v === 'string') return names.get(v) ?? (field.type === 'date' ? formatDate(v) : v);
    return v === undefined || v === null ? '' : String(v);
  };
  const value = Array.isArray(node.value) ? node.value.map(show).join(def?.value.endsWith('Range') ? ' and ' : ', ') : show(node.value);
  return [field.name, def?.label ?? node.op, value].filter((p) => p !== '').join(' ');
}

/** The views a grid slice can show: the ones that list rows. */
export const sliceViews = (doc: BaseDoc): ViewDef[] => doc.viewOrder.flatMap((id) => (doc.views[id] ? [doc.views[id]] : [])).filter((v) => ['grid', 'kanban', 'gallery', 'calendar', 'timeline'].includes(v.type));
