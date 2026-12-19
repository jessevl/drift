/**
 * @file GridHeader.tsx
 * @description The header row of the grid: one header per column with its type icon and name (a click selects the column; the chevron, a right click, Shift+F10 or the Menu key open the small field menu; a double click opens the field in the side panel), a resize grip, and drag to reorder (or Alt+Shift+← / → on a focused header); frozen columns stay on the left. The column whose field is open in the side panel wears the current-item marks. The dashed "+ Field" ghost column ends the row.
 * Used by: the grid.
 */
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { ChevronDown, Plus } from '@/items/icons/lucide';
import type { BaseDoc, FieldDef } from '@/items/bases/types';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { selectOpenFieldId } from '@/stores/selectors/baseRecord';
import { FieldTypeIcon } from '../fieldIcons';
import { fieldTypeLabel } from '../fieldLabels';
import { pendingConversion } from '../panels/convertTypes';
import { frozenStyle, GHOST_COL, NUMBER_COL, type Column } from './columns';
import { FROZEN_EDGE } from './frozenEdge';
import type { Range } from './selection';

const DRAG_TYPE = 'application/x-drift-base-field';

interface Props {
  doc: BaseDoc;
  columns: Column[];
  height: number;
  total: number;
  range: Range | null;
  readOnly: boolean;
  scrolledX: boolean;
  onSelectColumn: (col: number, extend: boolean) => void;
  /** Opens the small field menu at a header, its chevron or the pointer. */
  onFieldMenu: (field: FieldDef, anchor: PanelAnchor) => void;
  /** Opens the field in the side panel. */
  onEditField: (field: FieldDef) => void;
  /** Opens the new-field form in the side panel. */
  onAddField: () => void;
  onResizeStart: (event: PointerEvent, field: FieldDef) => void;
  /** Moves a field before another one (null: to the end). */
  onMoveField: (fieldId: string, beforeId: string | null) => void;
}

export function GridHeader({ doc, columns, height, total, range, readOnly, scrolledX, onSelectColumn, onFieldMenu, onEditField, onAddField, onResizeStart, onMoveField }: Props) {
  // Where a dragged column would land: before the column at this index.
  const [dropAt, setDropAt] = useState<number | null>(null);
  // A press on a resize grip must not start a column drag.
  const resizing = useRef(false);

  const dropIndex = (event: DragEvent<HTMLDivElement>, col: number) => {
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientX > box.left + box.width / 2 ? col + 1 : col;
  };
  const drop = (event: DragEvent, at: number) => {
    const id = event.dataTransfer.getData(DRAG_TYPE);
    setDropAt(null);
    if (!id) return;
    event.preventDefault();
    onMoveField(id, columns[at]?.field.id ?? null);
  };
  // The field open in the side panel: its column is marked and scrolled into view (the panel may have pushed it out).
  const openFieldId = useBaseRecordStore(selectOpenFieldId);
  const frozenWidth = columns.reduce((w, c) => (c.pinned ? w + c.width : w), NUMBER_COL);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const header = openFieldId ? row.current?.querySelector<HTMLElement>(`[data-field-id="${CSS.escape(openFieldId)}"]`) : null;
    const grid = header?.closest<HTMLElement>('[role="grid"]');
    if (!header || !grid || header.style.position === 'sticky') return;
    // Between the frozen columns and the sticky "+ Field" column; a column wider than that shows its start (its name).
    const reveal = () => {
      const box = header.getBoundingClientRect();
      const view = grid.getBoundingClientRect();
      const left = view.left + frozenWidth;
      const right = view.right - GHOST_COL;
      if (box.left < left) grid.scrollLeft -= left - box.left;
      else if (box.right > right) grid.scrollLeft += Math.min(box.right - right, box.left - left);
    };
    reveal();
    // The panel slides open after this and narrows the grid: reveal the column again as the grid's width settles.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [openFieldId, frozenWidth]);
  const onHeaderKey = (event: KeyboardEvent<HTMLButtonElement>, col: number) => {
    const field = columns[col]?.field;
    if (field && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      onFieldMenu(field, anchorOf(event.currentTarget));
      return;
    }
    if (readOnly || !event.altKey || !event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    if (!field) return;
    if (event.key === 'ArrowLeft' && col > 0) onMoveField(field.id, columns[col - 1]?.field.id ?? null);
    if (event.key === 'ArrowRight' && col < columns.length - 1) onMoveField(field.id, columns[col + 2]?.field.id ?? null);
  };

  return (
    <div ref={row} role="row" data-grid-header style={{ height, minWidth: total }} className="sticky top-0 z-20 flex border-b border-[var(--line)] bg-[var(--paper-2)] text-xs text-[var(--ink-2)]">
      <div role="columnheader" aria-label="Row number" style={{ width: NUMBER_COL }} className="sticky left-0 z-10 flex-shrink-0 border-r border-[var(--line)] bg-[var(--paper-2)]" />
      {columns.map((column, col) => {
        const field = column.field;
        const inColumn = range && col >= range.left && col <= range.right;
        const current = field.id === openFieldId;
        return (
          <div
            key={field.id}
            role="columnheader"
            data-testid="column-header"
            data-field-id={field.id}
            aria-current={current ? 'true' : undefined}
            onContextMenu={(e) => {
              e.preventDefault();
              onFieldMenu(field, { x: e.clientX, y: e.clientY });
            }}
            style={{ width: column.width, ...frozenStyle(column) }}
            draggable={!readOnly}
            onDragStart={(e) => {
              if (resizing.current) {
                e.preventDefault();
                return;
              }
              e.dataTransfer.setData(DRAG_TYPE, field.id);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
              e.preventDefault();
              setDropAt(dropIndex(e, col));
            }}
            onDragLeave={() => setDropAt(null)}
            onDrop={(e) => drop(e, dropIndex(e as DragEvent<HTMLDivElement>, col))}
            onDragEnd={() => setDropAt(null)}
            className={`relative flex flex-shrink-0 items-center border-r border-[var(--line)] ${column.pinned ? `z-10 bg-[var(--paper-2)] ${column.edge && scrolledX ? FROZEN_EDGE : ''}` : ''} ${inColumn || current ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : ''}`}
          >
            {current ? <span aria-hidden="true" data-testid="column-current" className="absolute inset-x-0 bottom-0 z-10 h-0.5 bg-[var(--coral)]" /> : null}
            {dropAt === col ? <span aria-hidden="true" data-testid="column-drop" className="absolute inset-y-0 left-0 z-20 w-0.5 bg-[var(--coral)]" /> : null}
            {dropAt === col + 1 && col === columns.length - 1 ? <span aria-hidden="true" className="absolute inset-y-0 right-0 z-20 w-0.5 bg-[var(--coral)]" /> : null}
            <button
              type="button"
              className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-3 text-left font-semibold hover:bg-[var(--hover)]"
              onClick={(e) => (e.detail <= 1 ? onSelectColumn(col, e.shiftKey) : onEditField(field))}
              onKeyDown={(e) => onHeaderKey(e, col)}
              aria-label={`${field.name} column`}
              aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Shift+F10"
              title={field.description ? `${fieldTypeLabel(field)} · ${field.description}` : fieldTypeLabel(field)}
            >
              <FieldTypeIcon type={field.type} className={`h-3.5 w-3.5 ${current ? 'text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'}`} />
              <span className="truncate">{field.name}</span>
              {pendingConversion(doc, field.id) ? <span className="flex-shrink-0 font-normal italic text-[var(--ink-3)]" data-testid="converting-badge">converting</span> : null}
            </button>
            <button type="button" aria-label={`${field.name} menu`} aria-haspopup="menu" onClick={(e) => onFieldMenu(field, anchorOf(e.currentTarget))} className="mr-1 flex h-6 w-5 items-center justify-center rounded hover:bg-[var(--hover)]">
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <div
              onPointerDown={(e) => {
                resizing.current = true;
                onResizeStart(e, field);
              }}
              onPointerUp={() => {
                resizing.current = false;
              }}
              draggable={false}
              className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-[var(--coral-line)]" aria-hidden="true" />
          </div>
        );
      })}
      {!readOnly ? (
        <div role="columnheader" aria-label="Add field" style={{ width: GHOST_COL }} className="sticky right-0 z-10 flex flex-shrink-0 border-l border-dashed border-[var(--line-2)] bg-[var(--paper-2)]">
          <button type="button" aria-label="Add field" data-testid="add-field-header" onClick={onAddField} className="flex w-full items-center gap-1 px-3 font-semibold hover:bg-[var(--hover)] hover:text-[var(--ink)]">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Field
          </button>
        </div>
      ) : (
        <div aria-hidden="true" style={{ width: GHOST_COL }} className="flex-shrink-0" />
      )}
      <div aria-hidden="true" className="flex-1" />
    </div>
  );
}
