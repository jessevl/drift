/**
 * @file KanbanView.tsx
 * @description The kanban view: one column per value of a select, status, checkbox, multi-select or member field, or per day, week, month, quarter or year of a date field, and swimlanes by the view's first grouping (the Group pill). Drag a card to another column or lane to write the field (Alt+arrows from the keyboard); a multi-select card shows in each of its options' columns and a move swaps that one option. Drag within a column to reorder (the manual position is kept in the view, not in the rows), collapse a column or a lane, "Add card" per column, a count per column with an optional WIP limit (over it is a warning, never a block), a cover from an attachment or page field, "No value" for empty cells. Conditional colors tint the cards.
 * Used by: the base view.
 */
import { useCallback, useMemo, useState, type DragEvent, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronRight } from '@/items/icons/lucide';
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, CellValue } from '@/items/bases/types';
import { getTodayISO } from '@/lib/dateUtils';
import { usePeopleStore } from '@/stores/peopleStore';
import { useRowColors } from '../colors';
import { setViewConfig } from '../docOps';
import { cardFieldsOf } from './cards';
import { CardList, ColumnHeader, type DropSpot } from './KanbanCards';
import { buildBoard, canWrite, dropPosition, valueForMove, valueForNew, type Axis, type KanbanColumn } from './kanbanModel';
import type { ViewSurfaceProps } from './types';
import { kanbanConfig } from './viewConfig';

const PER_COLUMN = 100;
const TAGGED = new Set(['select', 'status', 'multiSelect']);

export function KanbanView({ doc, view, fields, rows, byId, actions, readOnly, hasMore, onLoadMore, onExpand, update }: ViewSurfaceProps) {
  const cfg = useMemo(() => kanbanConfig(doc, view), [doc, view]);
  const field = doc.fields[cfg.groupField];
  const axis = useMemo<Axis | null>(() => (field ? { field, bucket: cfg.bucket } : null), [field, cfg.bucket]);
  const group = view.groups[0] && view.groups[0].field !== cfg.groupField && doc.fields[view.groups[0].field] ? view.groups[0] : undefined;
  const laneAxis = useMemo<Axis | null>(() => {
    const f = group ? doc.fields[group.field] : undefined;
    return f ? { field: f, bucket: group?.bucket ?? 'day' } : null;
  }, [doc, group]);
  const names = usePeopleStore((s) => s.names);
  const members = useMemo(() => Object.keys(names), [names]);
  const colors = useRowColors(doc, view);
  const manual = view.sorts.length === 0;
  const [drag, setDrag] = useState<{ rowId: string; lane: string; column: string } | null>(null);
  const [hover, setHover] = useState<DropSpot | null>(null);
  const [shown, setShown] = useState<Record<string, number>>({});
  const [foldedLanes, setFoldedLanes] = useState<ReadonlySet<string>>(new Set());
  const today = getTodayISO();
  const board = useMemo(
    () => (axis ? buildBoard({ doc, axis, lanes: group, rows, cardOrder: cfg.cardOrder, byManualOrder: manual, members: axis.field.type === 'member' ? members : [], today }) : null),
    [axis, doc, group, rows, cfg.cardOrder, manual, members, today],
  );
  const visible = useMemo(() => (board ? board.columns.filter((c) => !cfg.hiddenColumns.includes(c.key)) : []), [board, cfg.hiddenColumns]);
  const cardFields = useMemo(() => cardFieldsOf(doc, fields, cfg.cardFields, [cfg.groupField, cfg.coverField]), [doc, fields, cfg.cardFields, cfg.groupField, cfg.coverField]);
  const cover = cfg.coverField ? doc.fields[cfg.coverField] : undefined;

  const cellRows = useCallback((lane: string, column: string): BaseRow[] => board?.lanes.find((l) => l.key === lane)?.cells.get(column) ?? [], [board]);

  const moveCard = useCallback(
    (rowId: string, from: { lane: string; column: string }, to: DropSpot) => {
      const row = byId.get(rowId);
      if (!row || !axis || readOnly) return;
      const changes: Record<string, CellValue> = {};
      const next = valueForMove(axis, cellOf(row, axis.field), from.column, to.column);
      if (next !== undefined) changes[axis.field.id] = next;
      if (laneAxis && from.lane !== to.lane) {
        const lane = valueForMove(laneAxis, cellOf(row, laneAxis.field), from.lane, to.lane);
        if (lane !== undefined) changes[laneAxis.field.id] = lane;
      }
      if (Object.keys(changes).length > 0) actions.setCells({ [rowId]: changes }, byId, 'Move card');
      if (manual) {
        const others = cellRows(to.lane, to.column).filter((r) => r.id !== rowId);
        const position = dropPosition(others, Math.min(to.index, others.length), cfg.cardOrder);
        update((d) => setViewConfig(d, view.id, { cardOrder: { ...cfg.cardOrder, [rowId]: position } }));
      }
    },
    [byId, axis, laneAxis, readOnly, actions, manual, cellRows, cfg.cardOrder, update, view.id],
  );

  if (!axis || !board) {
    return (
      <p className="p-6 text-sm text-[var(--ink-2)]" data-testid="kanban-setup">
        Choose a select, status, checkbox, multi-select, member or date field to make columns from. Add one with Field in the toolbar, then pick it under Layout.
      </p>
    );
  }

  const toggleCollapsed = (key: string) => update((d) => setViewConfig(d, view.id, { collapsed: cfg.collapsed.includes(key) ? cfg.collapsed.filter((k) => k !== key) : [...cfg.collapsed, key] }));
  const tagged = (key: string) => key !== '' && TAGGED.has(axis.field.type);

  const addCard = async (lane: string, key: string) => {
    const cells: Record<string, CellValue> = {};
    const value = valueForNew(axis, key);
    if (value !== null) cells[axis.field.id] = value;
    if (laneAxis && canWrite(laneAxis)) {
      const laneValue = valueForNew(laneAxis, lane);
      if (laneValue !== null) cells[laneAxis.field.id] = laneValue;
    }
    const row = await actions.addRow(cells);
    if (row) onExpand(row.id);
  };

  const onCardKey = (event: KeyboardEvent, row: BaseRow, lane: string, column: KanbanColumn) => {
    if (!event.altKey || readOnly) return;
    const at = visible.findIndex((c) => c.key === column.key);
    const list = cellRows(lane, column.key);
    const inColumn = list.findIndex((r) => r.id === row.id);
    const from = { lane, column: column.key };
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const target = visible[at + (event.key === 'ArrowRight' ? 1 : -1)];
      if (!target) return;
      event.preventDefault();
      moveCard(row.id, from, { lane, column: target.key, index: cellRows(lane, target.key).length });
    } else if ((event.key === 'ArrowUp' && inColumn > 0) || (event.key === 'ArrowDown' && inColumn < list.length - 1)) {
      event.preventDefault();
      moveCard(row.id, from, { lane, column: column.key, index: inColumn + (event.key === 'ArrowDown' ? 1 : -1) });
    }
  };

  const dropOver = (event: DragEvent, lane: string, column: string, index: number) => {
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    if (hover?.lane !== lane || hover.column !== column || hover.index !== index) setHover({ lane, column, index });
  };
  const finish = () => {
    setDrag(null);
    setHover(null);
  };
  const dropZone = (lane: string, column: string) => ({
    onDragOver: (e: DragEvent) => dropOver(e, lane, column, cellRows(lane, column).filter((r) => r.id !== drag?.rowId).length),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (drag && hover) moveCard(drag.rowId, drag, hover);
      finish();
    },
  });

  const list = (lane: string, column: KanbanColumn) => {
    const shownKey = `${lane}\u0000${column.key}`;
    return (
      <CardList
        doc={doc}
        lane={lane}
        column={column}
        rows={cellRows(lane, column.key)}
        limit={shown[shownKey] ?? PER_COLUMN}
        cardFields={cardFields}
        cover={cover}
        readOnly={readOnly}
        dragId={drag?.rowId ?? null}
        hover={hover}
        tint={colors.row}
        onOpen={onExpand}
        onDragStart={(rowId) => setDrag({ rowId, lane, column: column.key })}
        onDragEnd={finish}
        onOver={(e, index) => dropOver(e, lane, column.key, index)}
        onKey={(e, row) => onCardKey(e, row, lane, column)}
        onShowMore={() => setShown((s) => ({ ...s, [shownKey]: (s[shownKey] ?? PER_COLUMN) + PER_COLUMN }))}
        onAdd={() => void addCard(lane, column.key)}
      />
    );
  };

  const header = (column: KanbanColumn) => (
    <ColumnHeader column={column} tagged={tagged(column.key)} count={board.totals.get(column.key) ?? 0} limit={cfg.wipLimits[column.key]} collapsed={cfg.collapsed.includes(column.key)} onToggle={() => toggleCollapsed(column.key)} />
  );
  const width = (key: string) => (cfg.collapsed.includes(key) ? 'w-12' : 'w-72');
  const more = hasMore ? (
    <button type="button" onClick={onLoadMore} className="h-9 flex-shrink-0 self-start rounded-md border border-[var(--line)] px-3 text-[13px] text-[var(--ink-2)]">
      Load more rows
    </button>
  ) : null;

  if (!group) {
    return (
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto bg-[var(--paper-2)] p-3" data-testid="kanban">
        {visible.map((column) => (
          <section
            key={column.key || 'none'}
            aria-label={`${column.label} column`}
            data-testid="kanban-column"
            data-column={column.key}
            {...dropZone('', column.key)}
            className={`flex max-h-full flex-shrink-0 flex-col rounded-[var(--radius-list)] border bg-[var(--paper)] ${hover?.column === column.key ? 'border-[var(--coral-line)]' : 'border-[var(--line)]'} ${width(column.key)}`}
          >
            {header(column)}
            {cfg.collapsed.includes(column.key) ? null : list('', column)}
          </section>
        ))}
        {more}
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-[var(--paper-2)] p-3" data-testid="kanban">
      <div className="flex w-max flex-col gap-3">
        <div className="sticky top-0 z-10 flex gap-3 bg-[var(--paper-2)]">
          {visible.map((column) => (
            <div key={column.key || 'none'} className={`flex-shrink-0 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] ${width(column.key)}`}>
              {header(column)}
            </div>
          ))}
        </div>
        {board.lanes.map((lane) => {
          const folded = foldedLanes.has(lane.key);
          return (
            <section key={lane.key || 'none'} aria-label={`${lane.label} swimlane`} data-testid="kanban-lane" data-lane={lane.key} className="flex flex-col gap-2">
              <button
                type="button"
                aria-expanded={!folded}
                onClick={() => setFoldedLanes((s) => (s.has(lane.key) ? new Set([...s].filter((k) => k !== lane.key)) : new Set([...s, lane.key])))}
                className="sticky left-0 flex w-fit items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)]"
              >
                {folded ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
                {lane.label}
                <span className="text-xs font-normal text-[var(--ink-2)]">{lane.count}</span>
              </button>
              {folded ? null : (
                <div className="flex gap-3">
                  {visible.map((column) => (
                    <div
                      key={column.key || 'none'}
                      aria-label={`${column.label}, ${lane.label}`}
                      role="group"
                      data-testid="kanban-column"
                      data-column={column.key}
                      {...dropZone(lane.key, column.key)}
                      className={`flex flex-shrink-0 flex-col rounded-[var(--radius-list)] border bg-[var(--paper)] pt-2 ${hover?.lane === lane.key && hover.column === column.key ? 'border-[var(--coral-line)]' : 'border-[var(--line)]'} ${width(column.key)}`}
                    >
                      {cfg.collapsed.includes(column.key) ? null : list(lane.key, column)}
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
        {more}
      </div>
    </div>
  );
}
