/**
 * @file GridRow.tsx
 * @description One row of the grid: the row header (number, open-comment badge, sub-row and expand buttons) and the cells, each drawn at rest (`CellView`) or with its editor open. A cell shows the selection (the coral focus outline and soft tint), find matches (the yellow highlighter), conditional tints, color scales and data bars, and the fill handle on the corner cell of the current range; frozen columns stay on the left with the shadow edge on the last one.
 * Used by: the grid.
 */
import type { CSSProperties, MouseEvent, PointerEvent } from 'react';
import { ChevronDown, ChevronRight, CornerDownRight, Maximize2, Undo2 } from '@/items/icons/lucide';
import { cellText } from '@/items/bases/format';
import type { BaseDoc, BaseRow, FieldDef } from '@/items/bases/types';
import { hueVar } from '@frameer/lib/hues';
import { CommentBadge } from '../CommentBadge';
import { isPendingValue, keptText, shownValue } from '../shownValue';
import type { RowColors } from '../colors';
import type { CellScale } from '../colorScales';
import { CellView } from './Cell';
import { CellEditor } from './CellEditor';
import { frozenStyle, GHOST_COL, NUMBER_COL, type Column } from './columns';
import { FROZEN_EDGE } from './frozenEdge';
import { OpenPill } from './OpenPill';
import { contains, rangeOf, rowSelected as isRowSelected, type Range, type Selection } from './selection';
import type { TreeInfo } from './treeModel';

export interface Editing {
  row: number;
  col: number;
  seed?: string;
}

/** What every row of one render shares. */
export interface RowContext {
  doc: BaseDoc;
  columns: Column[];
  sel: Selection | null;
  editing: Editing | null;
  readOnly: boolean;
  rowHeight: number;
  tall: boolean;
  scrolledX: boolean;
  colors: RowColors;
  scale: (row: BaseRow, fieldId: string) => CellScale | undefined;
  /** Find matches as `row|col`, and the current one. */
  matches: ReadonlySet<string>;
  /** The cells a fill handle drag would write (drawn dashed). */
  fillPreview: Range | null;
  offset: number;
  tree?: { info: Map<string, TreeInfo>; onToggle: (rowId: string) => void; onAddChild: (rowId: string) => void; onOutdent: (rowId: string) => void };
  onCellMouseDown: (row: number, col: number, event: MouseEvent) => void;
  onCellMouseEnter: (row: number, col: number) => void;
  onCellDoubleClick: (row: number, col: number) => void;
  onCellClick: (row: number, col: number, field: FieldDef, r: BaseRow) => void;
  onRowHeaderMouseDown: (row: number, event: MouseEvent) => void;
  onRowContextMenu: (row: number, r: BaseRow, event: MouseEvent) => void;
  onExpand: (rowId: string) => void;
  onCommit: (row: number, col: number, value: unknown) => void;
  onCancelEdit: () => void;
  onCreateOption: (fieldId: string, name: string) => string;
  onFillStart: (event: PointerEvent) => void;
}

const inFill = (r: Range | null, row: number, col: number) => r !== null && row >= r.top && row <= r.bottom && col >= r.left && col <= r.right;

export function GridRow({ ctx, r, index, style }: { ctx: RowContext; r: BaseRow; index: number; style: CSSProperties }) {
  const { doc, columns, sel, editing, readOnly, tree } = ctx;
  const rowTint = ctx.colors.row(r);
  const selected = sel !== null && isRowSelected(sel, index);
  const range = sel ? rangeOf(sel) : null;
  const info = tree?.info.get(r.id);
  return (
    <div
      role="row"
      aria-rowindex={index + ctx.offset + 2}
      aria-selected={selected}
      data-testid="base-row"
      style={{ ...style, ...(selected ? undefined : rowTint) }}
      onContextMenu={(event) => ctx.onRowContextMenu(index, r, event)}
      className={`group/row flex border-b border-[var(--line)] ${selected ? 'bg-[var(--coral-soft)]' : rowTint ? '' : 'hover:bg-[var(--hover)]'}`}
    >
      <div role="rowheader" style={{ width: NUMBER_COL }} className="sticky left-0 z-10 flex flex-shrink-0 items-center justify-between border-r border-[var(--line)] bg-[var(--paper-2)] pl-2 pr-1 text-xs text-[var(--ink-2)]" onMouseDown={(e) => ctx.onRowHeaderMouseDown(index, e)}>
        <span>{index + ctx.offset + 1}</span>
        <CommentBadge rowId={r.id} />
        {tree && !readOnly ? (
          <button type="button" aria-label={`Add a sub-row under row ${index + 1}`} data-testid="add-subrow" onClick={(e) => { e.stopPropagation(); tree.onAddChild(r.id); }} className="flex h-6 w-6 items-center justify-center rounded opacity-0 hover:bg-[var(--hover)] focus-visible:opacity-100 group-hover/row:opacity-100">
            <CornerDownRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
        {tree && !readOnly && (info?.depth ?? 0) > 0 ? (
          <button type="button" aria-label={`Move row ${index + 1} to the top level`} data-testid="outdent-row" onClick={(e) => { e.stopPropagation(); tree.onOutdent(r.id); }} className="flex h-6 w-6 items-center justify-center rounded opacity-0 hover:bg-[var(--hover)] focus-visible:opacity-100 group-hover/row:opacity-100">
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" aria-label={`Expand row ${index + 1}`} onClick={(e) => { e.stopPropagation(); ctx.onExpand(r.id); }} className="flex h-6 w-6 items-center justify-center rounded opacity-0 hover:bg-[var(--hover)] focus-visible:opacity-100 group-hover/row:opacity-100">
          <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {columns.map((column, col) => {
        const field = column.field;
        const isFocus = sel?.focus.row === index && sel.focus.col === col;
        const inRange = sel !== null && contains(sel, index, col);
        const isEditing = editing?.row === index && editing.col === col;
        const match = ctx.matches.has(`${index}|${col}`);
        const scale = ctx.scale(r, field.id);
        const tint = inRange && !isFocus ? undefined : (ctx.colors.cell(r, field.id) ?? scale?.style ?? rowTint);
        const fill = inFill(ctx.fillPreview, index, col);
        const value = shownValue(doc, r, field);
        return (
          <div
            key={field.id}
            role="gridcell"
            aria-selected={inRange}
            aria-colindex={col + 1}
            data-testid="base-cell"
            data-field={field.id}
            data-match={match || undefined}
            style={{ width: column.width, ...frozenStyle(column), ...tint, ...(match && !inRange ? { backgroundImage: `linear-gradient(${hueVar('yellow', 'mark')}, ${hueVar('yellow', 'mark')})` } : undefined) }}
            onMouseDown={(e) => !isEditing && ctx.onCellMouseDown(index, col, e)}
            onMouseEnter={() => ctx.onCellMouseEnter(index, col)}
            onDoubleClick={() => ctx.onCellDoubleClick(index, col)}
            onClick={() => isFocus && ctx.onCellClick(index, col, field, r)}
            className={`relative flex flex-shrink-0 items-center overflow-hidden border-r border-[var(--line)] px-2 text-[13px] text-[var(--ink)] ${column.pinned ? `${isFocus ? 'z-[11]' : 'z-10'} ${col === 0 ? 'font-medium' : ''} ${tint ? '' : 'bg-[var(--paper)]'} ${column.edge && ctx.scrolledX ? FROZEN_EDGE : ''}` : ''} ${inRange && !isFocus ? 'bg-[var(--coral-soft)]' : ''} ${isFocus ? `${column.pinned ? '' : 'z-[5]'} outline outline-2 -outline-offset-2 outline-[var(--coral)]` : ''} ${fill && !inRange ? 'outline-dashed outline-1 -outline-offset-2 outline-[var(--coral-line)]' : ''} ${ctx.tall || column.wrap ? 'items-start py-1.5' : ''}`}
          >
            {scale?.bar ? <span aria-hidden="true" data-testid="data-bar" className="pointer-events-none absolute inset-y-1 left-0 rounded-r-sm" style={{ width: `${Math.round(scale.bar.share * 100)}%`, background: hueVar(scale.bar.hue, 'mark') }} /> : null}
            {tree && field.id === doc.primaryField ? (
              <span className="flex flex-shrink-0 items-center" style={{ paddingLeft: (info?.depth ?? 0) * 16 }}>
                {info?.hasChildren ? (
                  <button type="button" aria-expanded={!info.collapsed} aria-label={info.collapsed ? 'Show sub-rows' : 'Hide sub-rows'} data-testid="toggle-subrows" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); tree.onToggle(r.id); }} className="mr-0.5 flex h-5 w-5 items-center justify-center rounded hover:bg-[var(--hover)]">
                    {info.collapsed ? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>
                ) : (
                  <span className="inline-block w-5" aria-hidden="true" />
                )}
              </span>
            ) : null}
            {isEditing ? (
              <CellEditor field={field} row={r} value={value} seed={editing.seed} onCommit={(v) => ctx.onCommit(index, col, v)} onCancel={ctx.onCancelEdit} onCreateOption={(name) => ctx.onCreateOption(field.id, name)} />
            ) : (
              <span className={`relative flex min-w-0 flex-1 ${ctx.tall ? 'flex-wrap' : ''} ${column.wrap ? 'whitespace-normal break-words [&_.truncate]:whitespace-normal' : ''} ${isPendingValue(r, field) ? 'underline decoration-dotted underline-offset-2' : ''}`} title={cellText(field, value)}>
                <CellView field={field} value={value} kept={keptText(r, field)} />
              </span>
            )}
            {range && index === range.bottom && col === range.right && !editing && !readOnly ? (
              <span
                data-testid="fill-handle"
                title="Drag to fill (⌘D fills down, ⌘R fills right)"
                aria-hidden="true"
                onPointerDown={ctx.onFillStart}
                className="absolute bottom-0 right-0 z-[12] h-2.5 w-2.5 cursor-crosshair border border-[var(--paper)] bg-[var(--coral)]"
              />
            ) : null}
            {col === 0 && selected && range?.top === range?.bottom && !isEditing ? <OpenPill onOpen={() => ctx.onExpand(r.id)} /> : null}
          </div>
        );
      })}
      <div aria-hidden="true" style={{ width: GHOST_COL }} className="sticky right-0 z-10 flex-shrink-0 border-l border-dashed border-[var(--line-2)] bg-[var(--paper-2)]" />
      <div aria-hidden="true" className="flex-1" />
    </div>
  );
}
