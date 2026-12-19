/**
 * @file ChartView.tsx
 * @description The chart view of a base: one chart from the view's `config.chart`, a type picker, a template picker, a Settings button that opens the chart's settings in the base's side panel, and the drill-down side panel with "Save as grid view". It also renders inside the `/base` embed (without settings or saving). This module and everything under `charts/` load as one lazy chunk.
 * Used by: the base view and the base embed (lazy).
 */
import { useCallback, useMemo, useState } from 'react';
import { ChartArea, ChartBar, ChartColumn, ChartLine, ChartPie, ChartScatter, Hash, LayoutTemplate, Settings2 } from '@/items/icons/lucide';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import type { BaseDoc, FilterNode, ViewDef } from '@/items/bases/types';
import { addView, setViewFilter } from '../docOps';
import { toggleSettings, useSettingsShown } from '../panel/showSettings';
import { changeViewChart } from '../panel/settingsOps';
import { ChartPanel, type Drill } from './ChartPanel';
import { ChartTemplateList } from './ChartTemplateList';
import { defaultChartSpec, readChartSpec, type ChartSpec, type ChartType } from './chartSpec';
import { DrillPanel } from './DrillPanel';

const TYPE_ICONS: {
  type: ChartType;
  label: string;
  Icon: typeof ChartColumn;
}[] = [
  { type: 'bar', label: 'Vertical bar', Icon: ChartColumn },
  { type: 'barH', label: 'Horizontal bar', Icon: ChartBar },
  { type: 'line', label: 'Line', Icon: ChartLine },
  { type: 'area', label: 'Area', Icon: ChartArea },
  { type: 'donut', label: 'Donut', Icon: ChartPie },
  { type: 'number', label: 'Number', Icon: Hash },
  { type: 'scatter', label: 'Scatter', Icon: ChartScatter },
];

interface Props {
  baseId: string;
  workspace: string;
  doc: BaseDoc;
  view: ViewDef;
  search: string;
  /** Changes when the base's rows change. */
  rowsKey: string;
  /** False in a read-only embed: no settings, no saving views. */
  editable: boolean;
  update: (change: (doc: BaseDoc) => BaseDoc) => void;
  onOpenRow: (rowId: string) => void;
  /** Switches to another view (the grid view that "Save as grid view" made). */
  onOpenView: (viewId: string) => void;
}

export function ChartView({ baseId, workspace, doc, view, search, rowsKey, editable, update, onOpenRow, onOpenView }: Props) {
  const stored = view.config.chart;
  const spec = useMemo(() => (stored === undefined ? defaultChartSpec(doc) : readChartSpec(doc, stored)), [stored, doc]);
  const [drill, setDrill] = useState<Drill | null>(null);
  const [templates, setTemplates] = useState<PanelAnchor | null>(null);
  const settingsOpen = useSettingsShown({ kind: 'view', viewId: view.id });

  const change = useCallback((fn: (s: ChartSpec) => ChartSpec) => update((d) => changeViewChart(d, view.id, fn)), [update, view.id]);

  const saveView = (filter: FilterNode, name: string) => {
    const made = addView(doc, name, 'grid');
    update(() => setViewFilter(made.doc, made.id, filter));
    onOpenView(made.id);
  };

  const toolbar = (
    <>
      {editable ? (
        <div role="group" aria-label="Chart type" className="flex items-center rounded-lg bg-[var(--paper-3)] p-0.5">
          {TYPE_ICONS.map(({ type, label, Icon }) => (
            <button
              key={type}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={spec.type === type}
              data-testid={`chart-type-${type}`}
              onClick={() => change((s) => ({ ...s, type }))}
              className={`flex h-7 w-7 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${spec.type === type ? 'bg-[var(--paper)] text-[var(--coral-ink)] shadow-[var(--shadow-pill)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}
      {editable ? (
        <button type="button" aria-haspopup="dialog" data-testid="chart-templates-button" onClick={(e) => setTemplates(anchorOf(e.currentTarget))} className="flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          <LayoutTemplate className="h-3.5 w-3.5" aria-hidden="true" />
          Templates
        </button>
      ) : null}
      {editable ? (
        <button
          type="button"
          aria-expanded={settingsOpen}
          data-testid="chart-settings-button"
          onClick={() => toggleSettings({ kind: 'view', viewId: view.id })}
          className={`flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${settingsOpen ? 'bg-[var(--active)] text-[var(--ink)]' : 'text-[var(--ink-2)]'}`}
        >
          <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
          Settings
        </button>
      ) : null}
    </>
  );

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden" data-testid="chart-view">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
        <ChartPanel baseId={baseId} doc={doc} spec={spec} baseFilter={view.filter} search={search} refreshKey={rowsKey} onSpecChange={editable ? change : undefined} onDrill={setDrill} toolbar={toolbar} name={spec.title || view.name} />
      </div>
      {drill ? <DrillPanel key={JSON.stringify(drill.filter)} baseId={baseId} workspace={workspace} doc={doc} drill={drill} onClose={() => setDrill(null)} onOpenRow={onOpenRow} onSaveView={editable ? saveView : undefined} /> : null}
      {templates ? (
        <FloatingPanel anchor={templates} onClose={() => setTemplates(null)} label="Chart templates">
          <ChartTemplateList
            doc={doc}
            onPick={(next) => {
              change(() => next);
              setTemplates(null);
            }}
          />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
