/**
 * @file Grid.tsx
 * @description The grid view: a virtualized table (only the visible rows are in the DOM) with a sticky glass header (the rows pass under it, styles/bases.css), frozen columns on the left (the primary field and the ones the view pins) that cast a shadow once scrolled sideways, a spreadsheet's selection (cell, range, row, column, more ranges with ⌘-click; keys in gridKeys.ts), editing in place, copy (TSV and an HTML table) and paste in the viewer's locale, a fill handle and ⌘D / ⌘R fills, find and replace (⌘F), undo and redo, collapsible groups (saved per view; in a base read in windows every group is laid out from the server's counts, windowGroups.ts, and the footers and group calculations count every row, serverAggregates.ts), sub-rows (a tree the server reads depth-first in a base read in windows, so it too jumps anywhere), column resize and reorder, and a row-expand button. The selection is drawn with the coral border and a soft tint, the current column header gets the tint.
 * Used by: the base view.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { toastError, toastSuccess } from '@frameer/components';
import type { WindowGroup } from '@/api/baseRowsApi';
import type { Aggregate, BaseDoc, BaseRow, FieldDef, ViewDef } from '@/items/bases/types';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList } from '@/items/ui/MenuList';
import { useRowColors } from '../colors';
import { cellScales } from '../colorScales';
import { rowMenuEntries } from './rowMenu';
import { useRowTaskStore } from '@/stores/rowTaskStore';
import { AGGREGATE_LABELS, aggregateCache, aggregateText, aggregatesFor } from './aggregates';
import { buildColumns, frozenStyle, GHOST_COL, NUMBER_COL } from './columns';
import { FROZEN_EDGE, useScrolledX } from './frozenEdge';
import { isEditable } from './editable';
import { clearRange, toHtml, toTsv } from './clipboard';
import { fillCells } from './fill';
import { findMatches } from './find';
import { FindBar } from './FindBar';
import { GridHeader } from './GridHeader';
import { GroupHeader, PendingRow } from './GroupHeader';
import { GridRow, type Editing, type RowContext } from './GridRow';
import { onGridKey } from './gridKeys';
import { pasteIntoGrid } from './gridPaste';
import { useWindowJump } from './windowJump';
import { buildLayout, type GridLine } from './layout';
import type { ServerAggregates } from './serverAggregates';
import { buildWindowLayout, visibleRowSpan } from './windowGroups';
import { addRange, clampSelection, extendRows, rangeOf, rowSelected, selectColumn, selectRow, single, type Range, type Selection } from './selection';
import type { RowActions } from './useRowActions';

const HEIGHTS = { short: 34, medium: 58, tall: 90 } as const;
const HEADER = 34;
const NO_JUMP = () => undefined;
const COMPUTED = new Set(['formula', 'lookup', 'rollup', 'autoNumber', 'createdTime', 'lastEditedTime', 'createdBy', 'lastEditedBy']);

export interface GridProps {
  doc: BaseDoc;
  view: ViewDef;
  /** The visible fields, in column order (frozen ones first, columns.ts). */
  fields: FieldDef[];
  /** The rows in display order (groups flatten into this order). */
  rows: BaseRow[];
  actions: RowActions;
  readOnly?: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  /** A base read in windows: `start` is the offset of `rows[0]` in the view's order, `total` the rows of the whole view; lines outside the loaded rows draw as placeholders and a scroll onto them calls `onJump` with a row offset. `groups` are the leaf groups of a window the server groups (windowGroups.ts), from which every group header and row line is laid out; `tree` says the server read the rows in tree order (a line is a row of that order). Absent for a base on the device; ignored in a tree the server did not read, and for groups the server does not order (those lay out the loaded rows). */
  windowed?: { start: number; total: number; onJump: (index: number) => void; groups?: WindowGroup[] | null; tree?: boolean };
  /** A base read in windows: the footer and group header calculations over every row (serverAggregates.ts); the ones it lacks are calculated over the loaded rows. */
  serverAggregates?: ServerAggregates | null;
  selection: Selection | null;
  onSelectionChange: (selection: Selection | null) => void;
  onExpand: (rowId: string) => void;
  onFieldMenu: (field: FieldDef, anchor: PanelAnchor) => void;
  onEditField: (field: FieldDef) => void;
  onAddField: () => void;
  onCreateOption: (fieldId: string, name: string) => string;
  /** Adds option names to fields (a paste) and returns the fields as they are now. */
  onCreateOptions: (missing: Map<string, string[]>) => Record<string, FieldDef>;
  onResizeColumn: (fieldId: string, width: number) => void;
  /** Moves a field before another one (null: to the end). */
  onMoveField: (fieldId: string, beforeId: string | null) => void;
  /** The groups the view keeps collapsed, and the toggle that saves it. */
  collapsedGroups: ReadonlySet<string>;
  onToggleGroup: (groupId: string) => void;
  /** Searches every row of a base read in windows (the view's search). */
  onSearchAll?: (query: string) => void;
  /** Parent-child rows: how each row sits in the tree and the gestures on it. Absent when the view shows rows flat. */
  tree?: RowContext['tree'];
  /** Sets the footer aggregate of a column in this view. */
  onAggregate: (fieldId: string, aggregate: Aggregate) => void;
}

/** The rows without repeats, first place kept. */
function uniqueRows(rows: BaseRow[]): BaseRow[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
}

/** Where a fill handle drag would reach from the source range to the cell under the pointer: down or right, whichever is further. */
function fillTarget(source: Range, row: number, col: number): Range | null {
  const down = row - source.bottom;
  const right = col - source.right;
  if (down <= 0 && right <= 0) return null;
  return down >= right ? { ...source, bottom: row } : { ...source, right: col };
}

export function Grid(props: GridProps) {
  const { doc, view, fields, rows, actions, readOnly = false, hasMore, onLoadMore, windowed, selection, onSelectionChange, onExpand, onFieldMenu, onEditField, onAddField, onCreateOption, onResizeColumn, onAggregate, tree } = props;
  const colors = useRowColors(doc, view);
  const scale = useMemo(() => cellScales(doc, view, rows), [doc, view, rows]);
  const [aggMenu, setAggMenu] = useState<{ field: FieldDef; anchor: PanelAnchor } | null>(null);
  // The row menu: right click on a row, or the Menu key on the focused cell.
  const [rowMenu, setRowMenu] = useState<{ ids: string[]; anchor: PanelAnchor } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const [find, setFind] = useState<{ query: string; scope: string } | null>(null);
  const [fill, setFill] = useState<{ source: Range; target: Range | null } | null>(null);
  const dragging = useRef(false);
  const { scrolledX, onScroll } = useScrolledX();
  // A grouped window the server orders and counts: every line of the view is known, the rows are read by offset.
  const windowGroups = windowed?.groups;
  const grouped = useMemo(() => (windowGroups && view.groups.length > 0 && !tree ? buildWindowLayout(doc, view, windowGroups, props.collapsedGroups) : null), [windowGroups, doc, view, tree, props.collapsedGroups]);
  // Groups laid out from the loaded rows of a window: a list group's window holds a row once per group, the layout once.
  const lines = useMemo(() => (grouped ? [] : buildLayout(windowGroups !== undefined && view.groups.length > 0 ? uniqueRows(rows) : rows, doc, view.groups, props.collapsedGroups)), [grouped, windowGroups, rows, doc, view.groups, props.collapsedGroups]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  // Footer and group-header results over the loaded rows, kept per rows array: a render that changes no row (an arrow
  // key, a scroll) reads them from the cache instead of walking every row again.
  const [aggValue] = useState(aggregateCache);
  const rowHeight = HEIGHTS[view.rowHeight ?? 'short'];
  const columns = useMemo(() => buildColumns(doc, view, fields, widths), [doc, view, fields, widths]);
  const widthOf = useCallback((f: FieldDef) => columns.find((c) => c.field.id === f.id)?.width ?? 0, [columns]);
  const total = NUMBER_COL + columns.reduce((n, c) => n + c.width, 0) + GHOST_COL;

  const jumping = windowed !== undefined && (!tree || windowed.tree === true) && (view.groups.length === 0 || grouped !== null);
  const offset = jumping ? windowed.start : 0;
  /** The line at a virtual index: a group header, a loaded row (its index in `rows`), a row not loaded yet, or nothing. */
  const lineAt = (i: number): GridLine | { kind: 'pending'; number: number } | null => {
    if (grouped) {
      const l = grouped.lineAt(i);
      if (!l) return null;
      if (l.kind === 'group') return { ...l, rows: rows.slice(Math.max(0, l.rowStart - offset), Math.max(0, l.rowStart + l.count - offset)) };
      const row = rows[l.offset - offset];
      return row ? { kind: 'row', row, index: l.offset - offset } : { kind: 'pending', number: l.offset + 1 };
    }
    return lines[i - offset] ?? (jumping ? { kind: 'pending', number: i + 1 } : null);
  };
  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualizer is only read in this component
  const virtual = useVirtualizer({
    count: grouped ? grouped.total : jumping ? Math.max(windowed.total, offset + lines.length) : lines.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (lineAt(i)?.kind === 'group' ? 32 : rowHeight),
    overscan: 12,
  });
  const items = virtual.getVirtualItems();
  const last = items[items.length - 1];
  // The rows on screen as offsets of the view's order (a grouped window skips its header lines).
  const span = grouped ? visibleRowSpan(grouped, items.map((i) => i.index)) : items[0] && last ? { first: items[0].index, last: last.index } : undefined;
  const loaded = grouped ? rows.length : lines.length;
  useEffect(() => {
    if (hasMore && span && span.last - offset >= loaded - 25) onLoadMore();
  }, [hasMore, span?.last, loaded, offset, onLoadMore]); // eslint-disable-line react-hooks/exhaustive-deps -- `span` is new each render; its last offset is what matters
  useWindowJump(jumping, span?.first, span?.last, offset, loaded, windowed?.onJump ?? NO_JUMP);
  const aggregateOf = (fieldId: string) => view.fields.find((v) => v.id === fieldId)?.aggregate;

  const sel = selection ? clampSelection(selection, rows.length, fields.length) : null;
  const lineOfRow = useMemo(() => {
    const map = new Map<number, number>();
    lines.forEach((l, i) => l.kind === 'row' && map.set(l.index, i));
    return map;
  }, [lines]);
  const select = (next: Selection) => {
    onSelectionChange(next);
    const line = grouped ? grouped.lineOfRow(offset + next.focus.row) : lineOfRow.get(next.focus.row);
    if (line !== undefined) virtual.scrollToIndex(grouped ? line : line + offset, { align: 'auto' });
  };
  const focusGrid = () => scroller.current?.focus({ preventScroll: true });

  const matches = useMemo(() => (find ? findMatches(rows, fields, find.query, find.scope || undefined) : []), [find, rows, fields]);
  const matchSet = useMemo(() => new Set(matches.map((m) => `${m.row}|${m.col}`)), [matches]);

  const startEdit = (row: number, col: number, seed?: string) => {
    const f = fields[col];
    if (readOnly || !f || !isEditable(f)) return;
    setEditing({ row, col, seed });
  };

  // A row added from the grid (a click on the empty lines, Tab on the last cell) is selected once it shows: a sort or a
  // group may place it anywhere, so it is found by id. A base read in windows has no last row on the device to add after.
  const [added, setAdded] = useState<{ id: string; col: number } | null>(null);
  const canAppend = !readOnly && !hasMore && windowed === undefined;
  const appendRow = (col: number) => {
    if (!canAppend) return;
    void actions.addRow().then((row) => {
      if (row) setAdded({ id: row.id, col });
    });
  };
  const addedAt = added ? rows.findIndex((r) => r.id === added.id) : -1;
  useEffect(() => {
    if (!added || addedAt < 0) return;
    select(single(addedAt, Math.min(added.col, Math.max(0, fields.length - 1))));
    focusGrid();
    setAdded(null); // the row is selected once, when it first shows
    // Runs when the added row shows up in the rows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addedAt]);

  // Drag to extend the selection, and the end of a fill handle drag.
  const fillRef = useRef(fill);
  fillRef.current = fill;
  useEffect(() => {
    const up = () => {
      dragging.current = false;
      const f = fillRef.current;
      if (!f) return;
      setFill(null);
      if (f.target) {
        actions.setCells(fillCells(rows, fields, f.source, f.target), byId, 'Fill');
        onSelectionChange({ anchor: { row: f.target.top, col: f.target.left }, focus: { row: f.target.bottom, col: f.target.right } });
      }
    };
    window.addEventListener('mouseup', up);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('mouseup', up);
      window.removeEventListener('pointerup', up);
    };
  }, [actions, rows, fields, byId, onSelectionChange]);

  const startResize = (event: ReactPointerEvent, field: FieldDef) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startW = widthOf(field);
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    let current = startW;
    const moveHandler = (e: PointerEvent) => {
      current = Math.max(80, Math.min(640, startW + e.clientX - startX));
      setWidths((w) => ({ ...w, [field.id]: current }));
    };
    const upHandler = () => {
      target.removeEventListener('pointermove', moveHandler);
      target.removeEventListener('pointerup', upHandler);
      onResizeColumn(field.id, current);
    };
    target.addEventListener('pointermove', moveHandler);
    target.addEventListener('pointerup', upHandler);
  };

  const ctx: RowContext = {
    doc,
    columns,
    sel,
    editing,
    readOnly,
    rowHeight,
    tall: rowHeight > HEIGHTS.short,
    scrolledX,
    colors,
    scale,
    matches: matchSet,
    fillPreview: fill?.target ?? null,
    offset,
    tree,
    onCellMouseDown: (row, col, e: ReactMouseEvent) => {
      if (e.button !== 0) return;
      dragging.current = true;
      setEditing(null);
      if (e.metaKey || e.ctrlKey) onSelectionChange(addRange(sel, row, col));
      else onSelectionChange(e.shiftKey && sel ? { anchor: sel.anchor, focus: { row, col }, extra: sel.extra } : single(row, col));
    },
    onCellMouseEnter: (row, col) => {
      if (fill) setFill({ ...fill, target: fillTarget(fill.source, row, col) });
      else if (dragging.current && sel) onSelectionChange({ anchor: sel.anchor, focus: { row, col }, extra: sel.extra });
    },
    onCellDoubleClick: (row, col) => startEdit(row, col),
    onCellClick: (_row, _col, field, r) => {
      // A checkbox toggles in one click on the cell that is already selected.
      if (readOnly || field.readOnly || COMPUTED.has(field.type)) return;
      if (field.type === 'checkbox') actions.setCells({ [r.id]: { [field.id]: r.data[field.id] === true ? false : true } }, byId);
    },
    onRowHeaderMouseDown: (row, e) => select(e.shiftKey ? extendRows(sel, row, fields.length) : e.metaKey || e.ctrlKey ? { ...selectRow(row, fields.length), extra: sel ? [...(sel.extra ?? []), rangeOf(sel)] : undefined } : selectRow(row, fields.length)),
    onRowContextMenu: (row, r, event) => {
      event.preventDefault();
      const inSel = sel !== null && rowSelected(sel, row);
      const range = sel ? rangeOf(sel) : null;
      const ids = inSel && range ? rows.slice(range.top, range.bottom + 1).map((x) => x.id) : [r.id];
      if (!inSel) onSelectionChange(selectRow(row, fields.length));
      setRowMenu({ ids, anchor: { x: event.clientX, y: event.clientY } });
    },
    onExpand,
    onCommit: (row, col, value) => {
      const r = rows[row];
      const f = fields[col];
      setEditing(null);
      focusGrid();
      if (r && f) actions.setCells({ [r.id]: { [f.id]: value } }, byId);
    },
    onCancelEdit: () => {
      setEditing(null);
      focusGrid();
    },
    onCreateOption,
    onFillStart: (event) => {
      if (!sel) return;
      event.preventDefault();
      event.stopPropagation();
      setFill({ source: rangeOf(sel), target: null });
    },
  };

  const range = sel ? rangeOf(sel) : null;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {find ? (
        <FindBar
          rows={rows}
          fields={fields}
          byId={byId}
          actions={actions}
          readOnly={readOnly}
          query={find.query}
          onQuery={(query) => setFind({ ...find, query })}
          scope={find.scope}
          onScope={(scope) => setFind({ ...find, scope })}
          matches={matches}
          focus={sel?.focus ?? null}
          onGo={(pos) => select(single(pos.row, pos.col))}
          onClose={() => {
            setFind(null);
            focusGrid();
          }}
          onSearchAll={windowed ? props.onSearchAll : undefined}
        />
      ) : null}
      <div
        ref={scroller}
        role="grid"
        aria-label="Rows"
        aria-rowcount={rows.length + 1}
        aria-colcount={fields.length}
        aria-multiselectable="true"
        tabIndex={0}
        data-testid="base-grid"
        onScroll={onScroll}
        onKeyDown={(event) =>
          onGridKey(event, {
            sel,
            editing,
            rows,
            fields,
            byId,
            readOnly,
            actions,
            page: Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / rowHeight) - 1),
            select,
            clear: () => onSelectionChange(null),
            startEdit,
            stopEdit: () => setEditing(null),
            appendRow: canAppend ? appendRow : undefined,
            focusGrid,
            openRowMenu: (ids) => {
              const box = scroller.current?.getBoundingClientRect();
              setRowMenu({ ids, anchor: { x: (box?.left ?? 0) + 80, y: (box?.top ?? 0) + 80 } });
            },
            openFind: () => setFind((f) => f ?? { query: '', scope: '' }),
          })
        }
        onCopy={(e) => {
          if (!sel || editing) return;
          e.preventDefault();
          e.clipboardData.setData('text/plain', toTsv(rows, fields, rangeOf(sel)));
          e.clipboardData.setData('text/html', toHtml(rows, fields, rangeOf(sel)));
        }}
        onCut={(e) => {
          if (!sel || editing) return;
          e.preventDefault();
          e.clipboardData.setData('text/plain', toTsv(rows, fields, rangeOf(sel)));
          e.clipboardData.setData('text/html', toHtml(rows, fields, rangeOf(sel)));
          if (!readOnly) actions.setCells(clearRange(rows, fields, rangeOf(sel)), byId, 'Cut cells');
        }}
        onPaste={(e) => {
          if (!sel || editing || readOnly) return;
          e.preventDefault();
          pasteIntoGrid(e.clipboardData.getData('text/plain'), { sel, rows, fields, byId, actions, createOptions: props.onCreateOptions });
        }}
        className="relative flex min-h-0 flex-1 flex-col overflow-auto bg-[var(--paper)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
      >
        <div style={{ minWidth: total, height: HEADER + virtual.getTotalSize() }} className="relative flex-shrink-0">
          <GridHeader
            doc={doc}
            columns={columns}
            height={HEADER}
            total={total}
            range={range}
            readOnly={readOnly}
            scrolledX={scrolledX}
            onSelectColumn={(col, extend) => select(extend && sel ? { anchor: { row: 0, col: sel.anchor.col }, focus: { row: Math.max(0, rows.length - 1), col } } : selectColumn(col, Math.max(1, rows.length)))}
            onFieldMenu={onFieldMenu}
            onEditField={onEditField}
            onAddField={onAddField}
            onResizeStart={startResize}
            onMoveField={props.onMoveField}
          />

          {items.map((item) => {
            const line = lineAt(item.index);
            const style = { position: 'absolute' as const, top: HEADER + item.start, height: item.size, minWidth: total, left: 0, right: 0 };
            if (!line) return null;
            if (line.kind === 'pending') return <PendingRow key={`pending-${item.index}`} number={line.number} style={style} />;
            if (line.kind === 'group') {
              const server = props.serverAggregates;
              return (
                <GroupHeader
                  key={line.id}
                  id={line.id}
                  label={line.label}
                  count={server?.count(line.id) ?? line.count}
                  depth={line.depth}
                  collapsed={line.collapsed}
                  style={style}
                  fields={fields}
                  columns={columns}
                  aggregateOf={aggregateOf}
                  valueOf={(field, agg) => server?.group(line.id, field.id, agg) ?? aggValue(line.rows, field, agg)}
                  onToggle={props.onToggleGroup}
                />
              );
            }
            // In groups a row may show under several keys (a list field): its line in the order tells them apart.
            return <GridRow key={view.groups.length > 0 ? `${line.row.id}@${line.index + offset}` : line.row.id} ctx={ctx} r={line.row} index={line.index} style={style} />;
          })}
        </div>
        {/* Empty grid lines carry on to the footer, so a short table still fills the stage. */}
        {/* A click on them adds a record, as on a spreadsheet's next empty line (the keyboard has Tab on the last cell and "+ Record"). */}
        <div aria-hidden="true" data-testid="grid-filler" onMouseDown={canAppend ? (e) => e.button === 0 && appendRow(Number((e.target as HTMLElement).closest<HTMLElement>('[data-col]')?.dataset.col ?? 0)) : undefined} style={{ minWidth: total, backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${rowHeight - 1}px, var(--line) ${rowHeight - 1}px, var(--line) ${rowHeight}px)` }} className="flex min-h-0 flex-1">
          <div style={{ width: NUMBER_COL }} className="sticky left-0 z-10 flex-shrink-0 border-r border-[var(--line)] bg-[var(--paper-2)]" />
          {columns.map((column, col) => (
            <div key={column.field.id} data-col={col} style={{ width: column.width, ...frozenStyle(column) }} className={`flex-shrink-0 border-r border-[var(--line)] ${column.pinned ? 'z-10 bg-[var(--paper)] [background-image:inherit]' : ''}`} />
          ))}
          <div style={{ width: GHOST_COL }} className="sticky right-0 z-10 flex-shrink-0 border-l border-dashed border-[var(--line-2)] bg-[var(--paper-2)]" />
        </div>
        <div role="row" data-testid="grid-footer" style={{ minWidth: total }} className="sticky bottom-0 z-20 flex h-8 flex-shrink-0 border-t border-[var(--line)] bg-[var(--paper-2)] text-xs text-[var(--ink-2)]">
          <div role="cell" aria-hidden="true" style={{ width: NUMBER_COL }} className="sticky left-0 z-10 flex-shrink-0 border-r border-[var(--line)] bg-[var(--paper-2)]" />
          {columns.map((column) => {
            const field = column.field;
            const agg = aggregateOf(field.id);
            const fromServer = agg && agg !== 'none' ? props.serverAggregates?.footer(field.id, agg) : undefined;
            const text = agg && fromServer !== undefined ? `${AGGREGATE_LABELS[agg]} ${fromServer}` : aggregateText(rows, field, agg, aggValue);
            return (
              <div key={field.id} role="cell" style={{ width: column.width, ...frozenStyle(column) }} className={`flex-shrink-0 border-r border-[var(--line)] ${column.pinned ? `z-10 bg-[var(--paper-2)] ${column.edge && scrolledX ? FROZEN_EDGE : ''}` : ''}`}>
                <button
                  type="button"
                  aria-label={`Footer calculation for ${field.name}: ${text || 'Calculate'}`}
                  data-testid="footer-aggregate"
                  title={fromServer === undefined && (hasMore || windowed) ? 'Calculated over the rows loaded so far' : undefined}
                  onClick={(e) => setAggMenu({ field, anchor: anchorOf(e.currentTarget) })}
                  className={`h-full w-full truncate px-2 text-left hover:bg-[var(--hover)] ${text ? 'font-medium text-[var(--ink)]' : 'opacity-0 hover:opacity-100 focus-visible:opacity-100'}`}
                >
                  {text || 'Calculate'}
                </button>
              </div>
            );
          })}
          <div aria-hidden="true" className="flex-1" />
        </div>
      </div>
      {rowMenu ? (
        <FloatingPanel anchor={rowMenu.anchor} onClose={() => setRowMenu(null)} label="Row actions" role="menu" className="w-[220px]">
          <MenuList
            onDone={() => setRowMenu(null)}
            entries={rowMenuEntries(rowMenu.ids.flatMap((id) => byId.get(id) ?? []), {
              rows,
              fields,
              actions,
              readOnly,
              onExpand,
              onCreateTask: (id) => {
                useRowTaskStore.getState().ask(id);
                onExpand(id);
              },
              copyText: (text) => void navigator.clipboard.writeText(text).then(() => toastSuccess('Copied')).catch(() => toastError('Could not copy')),
              tree: tree ? { depth: tree.info.get(rowMenu.ids[0] ?? '')?.depth ?? 0, onAddChild: tree.onAddChild, onOutdent: tree.onOutdent } : undefined,
            })}
          />
        </FloatingPanel>
      ) : null}
      {aggMenu ? (
        <FloatingPanel anchor={aggMenu.anchor} onClose={() => setAggMenu(null)} label={`Calculate ${aggMenu.field.name}`} role="menu">
          <MenuList
            onDone={() => setAggMenu(null)}
            entries={aggregatesFor(aggMenu.field).map((a) => ({
              id: a,
              label: AGGREGATE_LABELS[a],
              checked: (view.fields.find((v) => v.id === aggMenu.field.id)?.aggregate ?? 'none') === a,
              onSelect: () => onAggregate(aggMenu.field.id, a),
            }))}
          />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
