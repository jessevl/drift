/**
 * @file ChartPanel.tsx
 * @description One chart with its controls: loads the groups, builds the model, draws the figure (or the number, or the table), the legend (click an entry to hide that group), the note that groups past the limit are together in "Other", a Refresh button, "View as table" and the PNG/SVG export. Used by the chart view and by every chart block of a dashboard.
 * Used by: the chart view and the dashboard view.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Download, Minus, RefreshCw, Table2 } from '@/items/icons/lucide';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import type { BaseDoc, FilterNode } from '@/items/bases/types';
import { buildChartModel, formatValue, summarize } from './chartModel';
import { compareChange, drillFilter, HEIGHTS, isComplete, MAX_GROUPS, MAX_POINTS, MAX_SERIES, PERIOD_NAMES, type ChartSpec } from './chartSpec';
import { ChartFigure } from './ChartFigure';
import { ChartTable } from './ChartTable';
import { ChartLegend } from './ChartLegend';
import { deltaOf, sparkPath } from './kpi';
import { exportPng, exportSvg, type ExportBackground } from './exportChart';
import { layoutChart, type Mark } from './layout';
import { layoutScatter, summarizeScatter, type ScatterDot } from './scatter';
import { ScatterFigure, ScatterTable } from './ScatterFigure';
import { useChartData } from './useChartData';

export interface Drill {
  filter: FilterNode;
  title: string;
}

interface Props {
  baseId: string;
  doc: BaseDoc;
  spec: ChartSpec;
  baseFilter?: FilterNode;
  search?: string;
  /** Changes when rows change, to refetch. */
  refreshKey?: string;
  /** Hiding a group from the legend is saved in the spec only when this is set. */
  onSpecChange?: (change: (spec: ChartSpec) => ChartSpec) => void;
  onDrill: (drill: Drill) => void;
  /** Extra controls at the start of the chart's toolbar (settings, remove ...). */
  toolbar?: ReactNode;
  /** The chart's name for exports and the accessible label. */
  name: string;
  /** A dashboard in view mode: no refresh or export buttons, "View as table" as a quiet link, a number as a tile. */
  clean?: boolean;
}

/** "View as table" in a clean dashboard: a quiet link in the coral ink. */
const LINK = 'rounded text-[12.5px] text-[var(--coral-ink)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
const BTN = 'flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

export function ChartPanel({ baseId, doc, spec, baseFilter, search = '', refreshKey = '', onSpecChange, onDrill, toolbar, name, clean = false }: Props) {
  const [reload, setReload] = useState(0);
  const [table, setTable] = useState(false);
  const [local, setLocal] = useState<{ x?: string[]; g?: string[] }>({});
  const [exportAnchor, setExportAnchor] = useState<PanelAnchor | null>(null);
  const [background, setBackground] = useState<ExportBackground>('filled');
  const [exportError, setExportError] = useState('');
  const [width, setWidth] = useState(640);
  const box = useRef<HTMLDivElement>(null);

  // Hidden groups are the spec's, plus what a reader toggled in a read-only chart.
  const effective = useMemo<ChartSpec>(
    () => ({
      ...spec,
      x: { ...spec.x, hidden: local.x ?? spec.x.hidden },
      groupBy: { ...spec.groupBy, hidden: local.g ?? spec.groupBy.hidden },
    }),
    [spec, local],
  );
  const data = useChartData(baseId, doc, spec, baseFilter, search, `${refreshKey}:${reload}`);
  const model = useMemo(() => buildChartModel(doc, effective, data.groups, data.truncated), [doc, effective, data.groups, data.truncated]);
  const yField = doc.fields[spec.y.field];
  const height = HEIGHTS[spec.style.height];

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(240, Math.floor(el.clientWidth)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [table, data.status]);

  const scatter = spec.type === 'scatter';
  const layout = useMemo(() => (spec.type === 'number' || scatter ? null : layoutChart(model, effective, yField, width, height)), [model, effective, yField, width, height, spec.type, scatter]);
  const dots = useMemo(() => (scatter ? layoutScatter(doc, effective, data.points, width, height) : null), [scatter, doc, effective, data.points, width, height]);
  const summary = dots ? summarizeScatter(effective, dots) : summarize(effective, model);

  const drillDot = useCallback(
    (dot: ScatterDot) => {
      const filter: FilterNode = {
        all: [...(baseFilter ? [baseFilter] : []), spec.filter, { field: spec.x.field, op: '=', value: dot.x }, { field: spec.y.field, op: '=', value: dot.y }],
      };
      onDrill({ filter, title: dot.aria });
    },
    [baseFilter, spec.filter, spec.x.field, spec.y.field, onDrill],
  );

  const drill = useCallback(
    (cat: number, series: number) => {
      const category = model.categories[cat];
      if (!category) return;
      const s = model.legend.length > 1 ? model.series[series] : undefined;
      const filter = drillFilter(doc, effective, baseFilter, spec.type === 'number' ? null : category.key, s ? s.key : null, { x: model.allCategories.map((c) => c.key), series: model.legend.map((l) => l.key) });
      if (!filter) return; // "Other" of dates or lists: no filter lists its rows
      onDrill({ filter, title: `${category.label}${s ? ` · ${s.label}` : ''}` });
    },
    [doc, effective, baseFilter, model, onDrill, spec.type],
  );

  const toggle = (kind: 'x' | 'g', key: string) => {
    const current = kind === 'x' ? effective.x.hidden : effective.groupBy.hidden;
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    setLocal((l) => ({ ...l, [kind]: next }));
    onSpecChange?.((s) => (kind === 'x' ? { ...s, x: { ...s.x, hidden: next } } : { ...s, groupBy: { ...s.groupBy, hidden: next } }));
  };

  const svg = () => box.current?.querySelector<SVGSVGElement>('[data-testid="chart-figure"] > svg') ?? null;
  const save = async (kind: 'png' | 'svg') => {
    const el = svg();
    setExportAnchor(null);
    if (!el) return;
    setExportError('');
    try {
      if (kind === 'svg') exportSvg(el, name, background);
      else await exportPng(el, name, background);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'The export failed.');
    }
  };

  const legendKind = scatter
    ? dots && dots.legend.length > 1
      ? 'g'
      : null
    : spec.type === 'donut' || (spec.style.colorByValue && model.series.length === 1 && spec.type !== 'line' && spec.type !== 'area')
      ? 'x'
      : model.legend.length > 1
        ? 'g'
        : null;

  let body: ReactNode;
  if (!isComplete(spec)) {
    body = (
      <EmptyState kind="search" testId="chart-incomplete">
        Pick a field for the chart's axis in Settings.
      </EmptyState>
    );
  } else if (data.status === 'error') {
    body = (
      <p role="alert" className="p-4 text-sm text-[var(--ink-2)]">
        The chart could not load. {data.error}
      </p>
    );
  } else if (data.status !== 'ready') {
    body = <p className="p-4 text-sm text-[var(--ink-2)]">Loading the chart…</p>;
  } else if (spec.type === 'number') {
    const value = model.values[0]?.[0] ?? 0;
    body = (
      <div className="flex flex-col gap-1.5 px-1 py-2" data-testid="chart-kpi">
        <span className="text-[13px] text-[var(--ink-2)]">{spec.title || model.categories[0]?.label}</span>
        <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
          <button
            type="button"
            data-testid="chart-number"
            onClick={() => drill(0, 0)}
            className="rounded-lg text-left hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
            aria-label={`${model.categories[0]?.label ?? 'Number'}: ${formatValue(spec, yField, value)}${data.previous !== null ? `, ${compareWords(value, data.previous, spec.compare.period)}` : ''}. Show the rows.`}
          >
            <span className="text-4xl font-bold tracking-[-0.03em] tabular-nums text-[var(--ink)]" data-testid="chart-number-value">
              {formatValue(spec, yField, value)}
            </span>
          </button>
          <Spark values={data.trend} />
        </div>
        {data.previous !== null ? <Comparison current={value} previous={data.previous} period={spec.compare.period} format={(v) => formatValue(spec, yField, v)} /> : null}
      </div>
    );
  } else if (scatter && dots) {
    body = dots.empty ? (
      <EmptyState kind="search" testId="chart-empty">
        No rows with both numbers. Change the filter or the fields.
      </EmptyState>
    ) : table ? (
      <ScatterTable layout={dots} onDrill={drillDot} />
    ) : (
      <ScatterFigure layout={dots} summary={summary} onDrill={drillDot} />
    );
  } else if (model.empty || !layout) {
    body = (
      <EmptyState kind="search" testId="chart-empty">
        No rows to chart. Change the filter or add rows.
      </EmptyState>
    );
  } else if (table) {
    body = <ChartTable model={model} spec={effective} yField={yField} onDrill={drill} />;
  } else {
    body = <ChartFigure layout={layout} model={model} spec={effective} summary={summary} format={(v) => formatValue(spec, yField, v)} onDrill={(m: Mark) => drill(m.cat, m.series)} />;
  }

  return (
    <div className="flex min-h-0 flex-col" data-testid="chart-panel" data-chart-type={spec.type}>
      <div role="toolbar" aria-label={`${name} chart tools`} className={`flex flex-wrap items-center gap-1 ${clean ? 'pb-2' : 'pb-1'}`}>
        {spec.title && !(clean && spec.type === 'number') ? <h2 className={`mr-2 font-semibold text-[var(--ink)] ${clean ? 'text-[15px] font-[650]' : 'text-[15px]'}`}>{spec.title}</h2> : null}
        {toolbar}
        <span className="flex-1" />
        {data.status === 'ready' && data.truncated ? (
          <span role="status" data-testid="chart-truncated" className="rounded-md bg-[var(--paper-2)] px-2 py-1 text-xs text-[var(--ink)]">
            {scatter ? `Showing a sample of ${MAX_POINTS.toLocaleString()} rows. Add a filter to see the rest.` : `Groups past the first ${MAX_GROUPS} (${MAX_SERIES} series) are together in Other. Add a filter or a coarser axis to see them apart.`}
          </span>
        ) : null}
        {spec.type !== 'number' ? (
          <button type="button" className={clean ? LINK : BTN} aria-pressed={table} onClick={() => setTable((t) => !t)} data-testid="chart-table-toggle">
            {clean ? null : <Table2 className="h-3.5 w-3.5" aria-hidden="true" />}
            {table ? 'View as chart' : 'View as table'}
          </button>
        ) : null}
        {clean ? null : (
          <button type="button" className={BTN} aria-label="Refresh the chart" onClick={() => setReload((n) => n + 1)} data-testid="chart-refresh">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        {spec.type !== 'number' && !clean ? (
          <button type="button" className={BTN} aria-haspopup="dialog" onClick={(e) => setExportAnchor(anchorOf(e.currentTarget))} data-testid="chart-export">
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export
          </button>
        ) : null}
      </div>
      {exportError ? (
        <p role="alert" className="pb-1 text-xs text-[var(--ink-2)]">
          {exportError}
        </p>
      ) : null}
      <div
        ref={box}
        className="min-h-0 w-full overflow-hidden"
        style={{
          minHeight: spec.type === 'number' ? undefined : table ? Math.min(height, 360) : height,
        }}
      >
        {body}
      </div>
      {legendKind && !table && data.status === 'ready' && spec.style.legend && !(scatter ? dots?.empty : model.empty) ? (
        <ChartLegend
          entries={
            legendKind === 'x'
              ? model.allCategories
              : (dots?.legend ?? model.legend).map((s) => ({
                  key: s.key,
                  label: s.label,
                  color: s.color,
                  hidden: s.hidden,
                }))
          }
          onToggle={(key) => toggle(legendKind, key)}
          patterns={spec.style.patterns}
        />
      ) : null}
      {exportAnchor ? (
        <FloatingPanel anchor={exportAnchor} onClose={() => setExportAnchor(null)} label="Export the chart">
          <div className="flex w-56 flex-col gap-1 p-2">
            <button type="button" className="h-8 rounded-md px-2 text-left text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]" onClick={() => void save('png')} data-testid="chart-export-png">
              Save as PNG
            </button>
            <button type="button" className="h-8 rounded-md px-2 text-left text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]" onClick={() => void save('svg')} data-testid="chart-export-svg">
              Save as SVG
            </button>
            <label className="flex items-center gap-2 px-2 pt-1 text-[13px] text-[var(--ink)]">
              <input type="checkbox" checked={background === 'transparent'} onChange={(e) => setBackground(e.target.checked ? 'transparent' : 'filled')} />
              Transparent background
            </label>
          </div>
        </FloatingPanel>
      ) : null}
    </div>
  );
}

/** "+12% vs last month" with an arrow and words, so the direction never depends on color. */
function Comparison({ current, previous, period, format }: { current: number; previous: number; period: ChartSpec['compare']['period']; format: (v: number) => string }) {
  const delta = deltaOf(current, previous);
  const Icon = delta.direction === 'up' ? ArrowUp : delta.direction === 'down' ? ArrowDown : Minus;
  return (
    <span data-testid="chart-compare" className="flex items-center gap-1 text-[12.5px] text-[var(--ink-2)]">
      <Icon className="h-3.5 w-3.5 text-[var(--ink)]" aria-hidden="true" />
      <span>
        <b className="font-semibold text-[var(--ink)]">{delta.text}</b> vs {PERIOD_NAMES[period]} <span>({format(previous)})</span>
      </span>
    </span>
  );
}

/** The line of the last periods beside a number. It adds a shape to the figure, not information the words lack. */
function Spark({ values }: { values: number[] }) {
  const d = sparkPath(values, 108, 34);
  if (d === '') return null;
  return (
    <svg width="108" height="34" viewBox="0 0 108 34" aria-hidden="true" data-testid="chart-spark" className="ml-auto flex-shrink-0">
      <path d={d} fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: 'var(--chart-1)' }} />
    </svg>
  );
}

function compareWords(current: number, previous: number, period: ChartSpec['compare']['period']): string {
  const change = compareChange(current, previous);
  const how = change.direction === 'same' ? 'unchanged' : `${change.direction === 'up' ? 'up' : 'down'} ${change.percent === null ? 'from zero' : `${Math.abs(Math.round(change.percent * 10) / 10)}%`}`;
  return `${how} compared with ${PERIOD_NAMES[period]}`;
}
