/**
 * @file KanbanCards.tsx
 * @description The parts of a kanban column: its header (collapse, name, count with the WIP limit, warned when over it) and the list of cards of one column in one swimlane (drag to move or reorder, Alt+arrows from the keyboard, a drop line where the card will land, "Show more", "Add card"). The board itself is in KanbanView.
 * Used by: the kanban view.
 */
import type { CSSProperties, DragEvent, KeyboardEvent } from 'react';
import { ChevronsLeftRight, Plus } from '@/items/icons/lucide';
import { TagBadge } from '@/items/ui/TagBadge';
import type { BaseDoc, BaseRow, FieldDef } from '@/items/bases/types';
import { CardBody } from './CardBody';
import { CardCover } from './CardCover';
import { overLimit, type KanbanColumn } from './kanbanModel';

const COVER_HEIGHT = 120;

interface HeaderProps {
  column: KanbanColumn;
  /** Option columns show the option as a tag; the others as plain text. */
  tagged: boolean;
  count: number;
  limit: number | undefined;
  collapsed: boolean;
  onToggle: () => void;
}

export function ColumnHeader({ column, tagged, count, limit, collapsed, onToggle }: HeaderProps) {
  const over = overLimit(count, limit);
  return (
    <header className={`flex items-center gap-2 px-3 py-2 ${collapsed ? 'flex-col' : ''}`}>
      <button type="button" aria-label={collapsed ? `Expand ${column.label}` : `Collapse ${column.label}`} aria-expanded={!collapsed} onClick={onToggle} className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-[var(--ink-2)] hover:bg-[var(--hover)]">
        <ChevronsLeftRight className="h-4 w-4" aria-hidden="true" />
      </button>
      <span className={collapsed ? '[writing-mode:vertical-rl]' : 'min-w-0 truncate'}>{tagged ? <TagBadge tag={column.label} /> : <span className="text-[13px] font-medium text-[var(--ink-2)]">{column.label}</span>}</span>
      <span
        className={`rounded px-1 text-xs ${over ? 'bg-[var(--hue-orange-fill)] font-medium text-[var(--hue-orange-ink)]' : 'text-[var(--ink-2)]'}`}
        data-testid="kanban-count"
        data-over={over ? 'true' : undefined}
        title={over ? `More than the WIP limit of ${limit}` : undefined}
      >
        {limit ? `${count} / ${limit}` : count}
      </span>
      {over ? <span className="sr-only">Over the WIP limit</span> : null}
    </header>
  );
}

/** Where a dragged card would land: a lane, a column and an index among the column's other cards. */
export interface DropSpot {
  lane: string;
  column: string;
  index: number;
}

interface ListProps {
  doc: BaseDoc;
  lane: string;
  column: KanbanColumn;
  rows: BaseRow[];
  limit: number;
  cardFields: FieldDef[];
  cover: FieldDef | undefined;
  readOnly: boolean;
  dragId: string | null;
  hover: DropSpot | null;
  tint: (row: BaseRow) => CSSProperties | undefined;
  onOpen: (rowId: string) => void;
  onDragStart: (rowId: string) => void;
  onDragEnd: () => void;
  onOver: (event: DragEvent, index: number) => void;
  onKey: (event: KeyboardEvent, row: BaseRow) => void;
  onShowMore: () => void;
  onAdd: () => void;
}

export function CardList(p: ListProps) {
  const others = p.rows.filter((r) => r.id !== p.dragId);
  const here = p.hover?.lane === p.lane && p.hover.column === p.column.key;
  return (
    <>
      <ul className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2" aria-label={`${p.column.label} cards`}>
        {p.rows.slice(0, p.limit).map((row, i) => {
          const tint = p.tint(row);
          const at = others.findIndex((r) => r.id === row.id);
          return (
            <li key={row.id}>
              {here && p.hover?.index === at && p.dragId !== row.id ? <div className="mb-2 h-0.5 rounded bg-[var(--coral)]" aria-hidden="true" /> : null}
              <button
                type="button"
                draggable={!p.readOnly}
                data-testid="kanban-card"
                onClick={() => p.onOpen(row.id)}
                onKeyDown={(e) => p.onKey(e, row)}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', row.id);
                  p.onDragStart(row.id);
                }}
                onDragEnd={p.onDragEnd}
                onDragOver={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  p.onOver(e, at === -1 ? i : e.clientY < rect.top + rect.height / 2 ? at : at + 1);
                }}
                style={tint}
                className={`flex w-full flex-col overflow-hidden rounded-lg border border-[var(--line)] text-left focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${tint ? '' : 'bg-[var(--paper)] hover:bg-[var(--hover)]'} ${p.dragId === row.id ? 'opacity-40' : ''}`}
              >
                {p.cover ? <CardCover row={row} field={p.cover} height={COVER_HEIGHT} fit="crop" /> : null}
                <span className="flex flex-col gap-1 p-2.5">
                  <CardBody doc={p.doc} row={row} fields={p.cardFields} />
                </span>
              </button>
            </li>
          );
        })}
        {p.rows.length > p.limit ? (
          <li>
            <button type="button" onClick={p.onShowMore} className="h-8 w-full rounded-md text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)]">
              Show {Math.min(100, p.rows.length - p.limit)} more
            </button>
          </li>
        ) : null}
        {here && (p.hover?.index ?? 0) >= others.length ? <li className="h-0.5 rounded bg-[var(--coral)]" aria-hidden="true" /> : null}
      </ul>
      {!p.readOnly ? (
        <button type="button" aria-label={`Add card to ${p.column.label}`} onClick={p.onAdd} className="m-2 mt-0 flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)]">
          <Plus className="h-4 w-4" aria-hidden="true" /> Add card
        </button>
      ) : null}
    </>
  );
}
