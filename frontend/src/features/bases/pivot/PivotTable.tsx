/**
 * @file PivotTable.tsx
 * @description The pivot table: a grid virtualized both ways (only the rows and columns in view are drawn) under a sticky header in the grid's header look, with sticky row labels on the left (the frozen-edge shadow while scrolled sideways), subtotal lines that collapse their group, total lines and columns, optional heat shading in one hue, and a cell click that drills down. It is one ARIA grid: arrow keys, Home and End, Page Up and Down move the current cell (kept in view), Enter or Space opens its rows.
 * Used by: the pivot view and the dashboard's pivot block.
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight } from '@/items/icons/lucide';
import { hueVar } from '@frameer/lib/hues';
import { FROZEN_EDGE } from '../grid/frozenEdge';
import type { PivotColumn, PivotLine, PivotModel } from './pivotModel';

const ROW_H = 32;
const COL_W = 128;
const HEAD_W = 176;
const OVERSCAN = 4;

interface Props {
  model: PivotModel;
  label: string;
  /** Opens the rows behind a cell; absent when cells do not drill (they still take focus). */
  onCell?: (line: PivotLine, column: PivotColumn) => void;
  onToggleGroup?: (group: string) => void;
  /** The height of the scroll area; the container's when absent. */
  maxHeight?: number;
}

/** The background of a shaded cell: from the page to the hue's fill, which its ink reads on at 4.5:1. */
const heatBackground = (heat: number) => `color-mix(in oklab, ${hueVar('blue', 'fill')} ${Math.round(15 + heat * 85)}%, var(--paper))`;

export function PivotTable({ model, label, onCell, onToggleGroup, maxHeight }: Props) {
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, width: 800, height: 400 });
  const [active, setActive] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const dims = Math.max(1, model.rowNames.length);
  const headW = dims * HEAD_W;
  const headH = model.headers.length * ROW_H;
  const width = headW + model.columns.length * COL_W;
  const rowCount = model.lines.length;
  const colCount = model.columns.length;

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setView((v) => ({ ...v, width: el.clientWidth || v.width, height: el.clientHeight || v.height }));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The current cell stays inside the table when the layout shrinks (a group collapses).
  const r = Math.min(active.r, Math.max(0, rowCount - 1));
  const c = Math.min(active.c, Math.max(0, colCount - 1));

  const firstRow = Math.max(0, Math.floor(view.top / ROW_H) - OVERSCAN);
  const lastRow = Math.min(rowCount, Math.ceil((view.top + view.height) / ROW_H) + OVERSCAN);
  const firstCol = Math.max(0, Math.floor(view.left / COL_W) - OVERSCAN);
  const lastCol = Math.min(colCount, Math.ceil((view.left + view.width - headW) / COL_W) + OVERSCAN);
  const visibleCols = model.columns.slice(firstCol, lastCol);

  const reveal = useCallback(
    (row: number, col: number) => {
      const el = scroller.current;
      if (!el) return;
      const y = row * ROW_H;
      const x = col * COL_W;
      const bodyH = el.clientHeight - headH;
      const bodyW = el.clientWidth - headW;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y + ROW_H > el.scrollTop + bodyH) el.scrollTop = y + ROW_H - bodyH;
      if (x < el.scrollLeft) el.scrollLeft = x;
      else if (x + COL_W > el.scrollLeft + bodyW) el.scrollLeft = x + COL_W - bodyW;
    },
    [headH, headW],
  );

  const move = (row: number, col: number) => {
    const next = { r: Math.max(0, Math.min(rowCount - 1, row)), c: Math.max(0, Math.min(colCount - 1, col)) };
    setActive(next);
    reveal(next.r, next.c);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return; // a group's toggle button handles its own keys
    const page = Math.max(1, Math.floor((view.height - headH) / ROW_H) - 1);
    const moves: Record<string, () => void> = {
      ArrowDown: () => move(r + 1, c),
      ArrowUp: () => move(r - 1, c),
      ArrowRight: () => move(r, c + 1),
      ArrowLeft: () => move(r, c - 1),
      PageDown: () => move(r + page, c),
      PageUp: () => move(r - page, c),
      Home: () => (e.ctrlKey || e.metaKey ? move(0, 0) : move(r, 0)),
      End: () => (e.ctrlKey || e.metaKey ? move(rowCount - 1, colCount - 1) : move(r, colCount - 1)),
    };
    const fn = moves[e.key];
    if (fn) {
      e.preventDefault();
      fn();
      return;
    }
    const line = model.lines[r];
    const column = model.columns[c];
    if ((e.key === 'Enter' || e.key === ' ') && line && column && onCell) {
      e.preventDefault();
      onCell(line, column);
    }
  };

  const cellId = (row: number, col: number) => `${id}-${row}-${col}`;
  const scrolledX = view.left > 0;
  const stickyHead = (i: number) => ({ left: i * HEAD_W, width: HEAD_W });

  return (
    <div
      ref={scroller}
      role="grid"
      aria-label={label}
      aria-rowcount={rowCount + model.headers.length}
      aria-colcount={colCount + dims}
      aria-activedescendant={rowCount > 0 && colCount > 0 ? cellId(r, c) : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={(e) => {
        const el = e.currentTarget;
        setView((v) => ({ ...v, top: el.scrollTop, left: el.scrollLeft }));
      }}
      data-testid="pivot-table"
      style={maxHeight ? { maxHeight } : undefined}
      className="relative min-h-0 flex-1 overflow-auto text-[13px] focus-visible:outline-none"
    >
      <div style={{ width, height: headH + rowCount * ROW_H }} className="relative">
        <div role="rowgroup" className="sticky top-0 z-20 bg-[var(--paper-2)]">
          {model.headers.map((level, l) => (
            <div key={l} role="row" aria-rowindex={l + 1} style={{ height: ROW_H, width }} className="relative flex border-b border-[var(--line)] text-xs text-[var(--ink-2)]">
              {Array.from({ length: dims }, (_, i) => (
                <div key={i} role="columnheader" aria-colindex={i + 1} style={stickyHead(i)} className={`sticky z-10 flex flex-shrink-0 items-center border-r border-[var(--line)] bg-[var(--paper-2)] px-3 font-semibold ${i === dims - 1 && scrolledX ? FROZEN_EDGE : ''}`}>
                  <span className="truncate">{l === model.headers.length - 1 ? (model.rowNames[i] ?? '') : ''}</span>
                </div>
              ))}
              {level
                .filter((h) => h.start < lastCol && h.start + h.span > firstCol)
                .map((h) => (
                  <div key={h.start} role="columnheader" aria-colindex={dims + h.start + 1} aria-colspan={h.span > 1 ? h.span : undefined} title={h.label} style={{ left: headW + h.start * COL_W, width: h.span * COL_W }} className="absolute inset-y-0 flex items-center justify-end border-r border-[var(--line)] px-3 font-semibold">
                    <span className="truncate">{h.label}</span>
                  </div>
                ))}
            </div>
          ))}
        </div>
        <div role="rowgroup">
          <div style={{ height: firstRow * ROW_H }} aria-hidden="true" />
          {model.lines.slice(firstRow, lastRow).map((line, k) => {
            const row = firstRow + k;
            const strong = line.kind !== 'leaf';
            return (
              <div key={line.id} role="row" aria-rowindex={model.headers.length + row + 1} aria-expanded={line.group !== undefined ? !line.collapsed : undefined} style={{ height: ROW_H, width }} className={`relative flex border-b border-[var(--line)] ${strong ? 'font-semibold' : ''}`} data-testid={`pivot-line-${line.kind}`}>
                {Array.from({ length: dims }, (_, i) => (
                  <div key={i} role="rowheader" aria-colindex={i + 1} style={stickyHead(i)} className={`sticky z-10 flex flex-shrink-0 items-center gap-1 border-r border-[var(--line)] px-3 text-[var(--ink)] ${strong ? 'bg-[var(--paper-2)]' : 'bg-[var(--paper)]'} ${i === dims - 1 && scrolledX ? FROZEN_EDGE : ''}`}>
                    {i === 0 && line.group !== undefined && onToggleGroup ? (
                      <button type="button" aria-label={`${line.collapsed ? 'Expand' : 'Collapse'} ${line.labels[0] ?? 'group'}`} onClick={() => line.group !== undefined && onToggleGroup(line.group)} className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
                        {line.collapsed ? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                      </button>
                    ) : null}
                    <span className="truncate" title={line.labels[i]}>
                      {line.labels[i] ?? ''}
                    </span>
                  </div>
                ))}
                {visibleCols.map((column, j) => {
                  const col = firstCol + j;
                  const cell = model.cell(line, column);
                  const isActive = row === r && col === c;
                  const total = column.kind !== 'leaf';
                  return (
                    <div
                      key={column.id}
                      id={cellId(row, col)}
                      role="gridcell"
                      aria-colindex={dims + col + 1}
                      aria-selected={isActive}
                      title={cell.count > 0 ? `${cell.count.toLocaleString()} ${cell.count === 1 ? 'row' : 'rows'}` : undefined}
                      onClick={() => {
                        setActive({ r: row, c: col });
                        if (onCell && cell.count > 0) onCell(line, column);
                      }}
                      style={{ left: headW + col * COL_W, width: COL_W, ...(cell.heat !== null ? { background: heatBackground(cell.heat), color: hueVar('blue', 'ink') } : {}) }}
                      className={`absolute inset-y-0 flex items-center justify-end border-r border-[var(--line)] px-3 tabular-nums ${total && cell.heat === null ? 'bg-[var(--paper-2)]' : ''} ${cell.count > 0 && onCell ? 'cursor-pointer hover:bg-[var(--hover)]' : ''} ${isActive ? 'z-[1] outline outline-2 -outline-offset-2 outline-[var(--coral-line)]' : ''} ${cell.heat === null ? 'text-[var(--ink)]' : ''}`}
                    >
                      <span className="truncate">{cell.text}</span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
