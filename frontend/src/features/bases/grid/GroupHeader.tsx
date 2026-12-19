/**
 * @file GroupHeader.tsx
 * @description One group header line of the grid (the toggle with the group's name and row count, then the footer calculations of its rows under their columns), and the placeholder line of a row of a large base that is not loaded yet.
 * Used by: `Grid.tsx`.
 */
import type { CSSProperties } from 'react';
import { ChevronDown, ChevronRight } from '@/items/icons/lucide';
import type { Aggregate, FieldDef } from '@/items/bases/types';
import { AGGREGATE_LABELS } from './aggregates';
import { columnOffset, NUMBER_COL, type Column } from './columns';

interface Props {
  id: string;
  label: string;
  count: number;
  depth: number;
  collapsed: boolean;
  style: CSSProperties;
  fields: FieldDef[];
  columns: Column[];
  aggregateOf: (fieldId: string) => Aggregate | undefined;
  /** The text of a calculation of the group's rows. */
  valueOf: (field: FieldDef, agg: Aggregate) => string;
  onToggle: (id: string) => void;
}

export function GroupHeader({ id, label, count, depth, collapsed, style, fields, columns, aggregateOf, valueOf, onToggle }: Props) {
  return (
    <div role="row" style={style} className="flex items-center border-b border-[var(--line)] bg-[var(--paper-2)]">
      <div role="gridcell" className="sticky left-0 flex h-full items-center">
        <button type="button" aria-expanded={!collapsed} onClick={() => onToggle(id)} style={{ paddingLeft: 12 + depth * 16 }} className="sticky left-0 flex h-full items-center gap-1.5 pr-3 text-[13px] font-medium text-[var(--ink)]">
          {collapsed ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
          {label}
          <span data-testid="group-count" className="text-xs font-normal text-[var(--ink-2)]">
            {count.toLocaleString()}
          </span>
        </button>
      </div>
      {/* The footer calculations again, per group, under their own columns. */}
      {fields.map((field, col) => {
        const agg = aggregateOf(field.id);
        if (!agg || agg === 'none' || col === 0) return null;
        return (
          <span key={field.id} data-testid="group-aggregate" title={`${AGGREGATE_LABELS[agg]} of ${field.name}`} style={{ left: columnOffset(columns, col), width: columns.find((c) => c.field.id === field.id)?.width ?? 0 }} className="absolute top-0 flex h-full items-center justify-end truncate px-2 text-xs font-semibold tabular-nums text-[var(--ink)]">
            {valueOf(field, agg)}
          </span>
        );
      })}
    </div>
  );
}

/** A line of a large base that is not loaded yet: the window moves here once the scroll rests. */
export function PendingRow({ number, style }: { number: number; style: CSSProperties }) {
  return (
    <div aria-hidden="true" data-testid="base-row-placeholder" style={style} className="flex border-b border-[var(--line)]">
      <div style={{ width: NUMBER_COL }} className="sticky left-0 z-10 flex flex-shrink-0 items-center border-r border-[var(--line)] bg-[var(--paper-2)] pl-2 text-xs text-[var(--ink-2)]">
        {number}
      </div>
      <div className="my-2 ml-3 h-3 w-48 self-center rounded bg-[var(--hover)]" />
    </div>
  );
}
