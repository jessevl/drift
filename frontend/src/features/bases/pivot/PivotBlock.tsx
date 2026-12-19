/**
 * @file PivotBlock.tsx
 * @description The pivot block of a dashboard: a pivot table of the block's `spec` (a `PivotSpec`), narrowed by the dashboard's range, pick and filter bar when the block opts in. A cell opens its rows in the dashboard's drill-down panel; collapsing a group lasts for the visit.
 * Used by: the dashboard view.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Grid3x3 } from '@/items/icons/lucide';
import type { BaseDoc, FilterNode } from '@/items/bases/types';
import type { Drill } from '../charts/ChartPanel';
import { buildPivotModel, cellTitle, type PivotColumn, type PivotLine } from './pivotModel';
import { readPivotSpec } from './pivotSpec';
import { PivotTable } from './PivotTable';
import { usePivotData } from './usePivotData';

interface Props {
  baseId: string;
  doc: BaseDoc;
  spec: unknown;
  /** The view's filter, with the dashboard's bar when the block uses it. */
  baseFilter: FilterNode | undefined;
  refreshKey: string;
  height: number;
  onDrill: (drill: Drill) => void;
  /** The settings button while the layout is edited. */
  settings?: ReactNode;
}

export function PivotBlock({ baseId, doc, spec: raw, baseFilter, refreshKey, height, onDrill, settings }: Props) {
  const saved = useMemo(() => readPivotSpec(doc, raw), [doc, raw]);
  const [collapsed, setCollapsed] = useState<string[] | null>(null);
  const spec = useMemo(() => ({ ...saved, collapsed: collapsed ?? saved.collapsed }), [saved, collapsed]);
  const data = usePivotData(baseId, doc, spec, baseFilter, '', refreshKey);
  const model = useMemo(() => (data.result ? buildPivotModel(doc, spec, data.result) : null), [doc, spec, data.result]);
  const title = saved.rows.concat(saved.cols).map((d) => doc.fields[d.field]?.name ?? '').filter(Boolean).join(' × ') || 'Pivot';

  const open = (line: PivotLine, column: PivotColumn) => {
    if (!model || !data.result) return;
    const filter = model.drill(line, column);
    if (filter) onDrill({ filter: { all: [...(baseFilter ? [baseFilter] : []), filter] }, title: cellTitle(doc, spec, data.result, line, column) });
  };

  return (
    <div className="flex min-h-0 flex-col" data-testid="pivot-block">
      <div className="flex items-center gap-1.5 pb-1.5">
        <Grid3x3 className="h-4 w-4 text-[var(--ink-2)]" aria-hidden="true" />
        <h3 className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--ink)]">{title}</h3>
        {settings}
      </div>
      <div className="flex min-h-0 flex-col overflow-hidden rounded-md border border-[var(--line)]" style={{ height }}>
        {saved.rows.length + saved.cols.length === 0 ? <p className="p-3 text-[13px] text-[var(--ink-2)]">Choose the rows and columns in the block's settings.</p> : null}
        {data.status === 'error' ? <p role="alert" className="p-3 text-[13px] text-[var(--ink-2)]">{data.error}</p> : null}
        {model && !model.empty ? <PivotTable model={model} label={title} onCell={open} onToggleGroup={(g) => setCollapsed((c) => { const now = c ?? saved.collapsed; return now.includes(g) ? now.filter((x) => x !== g) : [...now, g]; })} /> : null}
        {model?.empty ? <p className="p-3 text-[13px] text-[var(--ink-2)]">No rows match.</p> : null}
        {!model && data.status !== 'error' && saved.rows.length + saved.cols.length > 0 ? <p className="p-3 text-[13px] text-[var(--ink-2)]">Loading the pivot…</p> : null}
      </div>
      {model && model.notes.length > 0 ? <p className="pt-1 text-xs text-[var(--ink-2)]">{model.notes.join(' ')}</p> : null}
    </div>
  );
}
