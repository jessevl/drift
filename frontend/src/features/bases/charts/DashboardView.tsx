/**
 * @file DashboardView.tsx
 * @description The dashboard view of a base: a grid of blocks (chart, number tiles, pivot, text note, grid-view slice, image) under a range control (Month, 3 months, Year, All), a pick menu and a shared filter bar that the blocks opt in to. It reads clean; "Edit layout" (a tool of the docked bar, owned by the base view, which passes `editing`) reveals the handles, resize grips, remove buttons, the filter editor and the gear of chart and pivot blocks, which opens the block's settings in the base's side panel (the block is marked as the current one; Done closes them). In that mode editors drag blocks to reorder them, drag the corner to resize (1 to 3 columns, height steps S to XL) or use the keyboard and the footer controls for the same; charts start from a blank chart or a template. Clicking a data point opens the rows in the shared drill-down panel. Blocks and the filter are stored in the view's `config`.
 * Used by: the base view and the base embed (lazy).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChartColumn, Grid3x3, ImageIcon, LayoutTemplate, RefreshCw, Settings2, StickyNote, Table2 } from '@/items/icons/lucide';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { newBaseId, type BaseDoc, type FilterNode, type ViewDef } from '@/items/bases/types';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { addView, setViewConfig, setViewFilter } from '../docOps';
import { toggleSettings } from '../panel/showSettings';
import { BlockFrame, type FrameChange } from './BlockFrame';
import { ChartPanel, type Drill } from './ChartPanel';
import { ChartTemplateList } from './ChartTemplateList';
import { defaultChartSpec, readChartSpec, type ChartSpec } from './chartSpec';
import { BLOCK_HEIGHTS, moveTo, moveBy, readBarFilter, readBlocks, SLICE_LIMITS, sliceViews, type DashboardBlock } from './dashboardBlocks';
import { ControlFields, PickMenu, RangeControl } from './DashboardControls';
import { DashboardFilterBar } from './DashboardFilterBar';
import { joinBar, pickField, pickFilter, rangeField, rangeFilter, readRange, type RangeId } from './dashboardRange';
import { DrillPanel } from './DrillPanel';
import { ImageBlock } from './ImageBlock';
import { SliceBlock } from './SliceBlock';
import { PivotBlock } from '../pivot/PivotBlock';
import { defaultPivotSpec } from '../pivot/pivotSpec';
import { Select } from '@frameer/components/ui';

const ICON_BTN = 'flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40';
const ADD_BTN = 'flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
const SELECT = 'h-7 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1 text-xs text-[var(--ink)]';
const SPAN_WORDS = { 1: '1 column', 2: '2 columns', 3: '3 columns' } as const;

interface Props {
  baseId: string;
  workspace: string;
  doc: BaseDoc;
  view: ViewDef;
  search: string;
  rowsKey: string;
  editable: boolean;
  /** The base's record count, for "Updated live from N records". */
  recordCount?: number;
  /** The layout is being edited (the base view's Edit layout tool is on). */
  editing?: boolean;
  update: (change: (doc: BaseDoc) => BaseDoc) => void;
  onOpenRow: (rowId: string) => void;
  onOpenView: (viewId: string) => void;
}

export function DashboardView({ baseId, workspace, doc, view, search, rowsKey, editable, recordCount, editing = false, update, onOpenRow, onOpenView }: Props) {
  const blocks = useMemo(() => readBlocks(view), [view]);
  const savedBar = useMemo(() => readBarFilter(view), [view]);
  const [readerBar, setReaderBar] = useState<FilterNode | null>(null);
  const [drill, setDrill] = useState<Drill | null>(null);
  // The block whose settings the side panel shows, marked as the current one.
  const panelOpen = useNavigationStore((s) => s.sidePanelOpen);
  const settingsBlockId = useBaseRecordStore((s) => (panelOpen && s.settings?.kind === 'block' && s.settings.viewId === view.id ? s.settings.blockId : null));
  const [templates, setTemplates] = useState<PanelAnchor | null>(null);
  const [reload, setReload] = useState(0);
  // Handles, grips and remove buttons only show while the layout is being edited; otherwise the dashboard reads clean.
  const layout = editable && editing;
  const [readerRange, setReaderRange] = useState<RangeId | null>(null);
  const [pickValue, setPickValue] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const refocus = useRef<string | null>(null);

  // Readers filter for their own visit; editors save the filter with the view, so everyone opens the dashboard the same way.
  const bar = editable ? savedBar : (readerBar ?? savedBar);
  const setBar = (next: FilterNode) => (editable ? update((d) => setViewConfig(d, view.id, { filter: next })) : setReaderBar(next));
  const range = editable ? readRange(view) : (readerRange ?? readRange(view));
  const setRange = (next: RangeId) => (editable ? update((d) => setViewConfig(d, view.id, { range: next })) : setReaderRange(next));
  const rf = rangeField(doc, view);
  const pf = pickField(doc, view);
  // The range and the pick join the filter bar for every block that uses it.
  const liveBar = joinBar(bar, rangeFilter(range, rf?.id ?? '', new Date()), pickFilter(pf, pickValue));

  // Block settings belong to Edit layout: Done (or leaving the dashboard) closes them.
  useEffect(() => {
    if (!editable || layout) return;
    const open = useBaseRecordStore.getState().settings;
    if (open?.kind === 'block' && open.viewId === view.id) useBaseRecordStore.getState().closeSettings();
  }, [editable, layout, view.id]);

  // Moving a block re-inserts its DOM node, which drops focus; put it back on the handle that was used.
  useEffect(() => {
    if (!refocus.current) return;
    document.querySelector<HTMLElement>(`[data-handle="${refocus.current}"]`)?.focus();
    refocus.current = null;
  });

  const setBlocks = useCallback((next: (b: DashboardBlock[]) => DashboardBlock[]) => update((d) => setViewConfig(d, view.id, { blocks: next(readBlocks(d.views[view.id] ?? view)) })), [update, view]);
  const patchBlock = (id: string, patch: Partial<DashboardBlock>) => setBlocks((bs) => bs.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const blank = (kind: DashboardBlock['kind'], extra: Partial<DashboardBlock> = {}): DashboardBlock => ({ id: newBaseId('c'), kind, span: kind === 'chart' ? 2 : 1, height: 'M', useFilter: true, ...extra });
  const addBlock = (block: DashboardBlock) => setBlocks((bs) => [...bs, block]);

  const say = (next: { index: number; span: number; height: string }) => setAnnouncement(`Block ${next.index + 1} of ${blocks.length}, ${SPAN_WORDS[next.span as 1 | 2 | 3]}, height ${next.height}`);
  const move = (id: string, by: -1 | 1) => {
    const i = blocks.findIndex((b) => b.id === id);
    const b = blocks[i];
    if (!b) return;
    refocus.current = id;
    setBlocks((bs) => moveBy(bs, id, by));
    say({ index: Math.min(blocks.length - 1, Math.max(0, i + by)), span: b.span, height: heightOf(b) });
  };
  const heightOf = (b: DashboardBlock) => (b.kind === 'chart' ? readChartSpec(doc, b.spec).style.height : b.height);
  const resize = (b: DashboardBlock, change: FrameChange) => {
    const index = blocks.findIndex((x) => x.id === b.id);
    refocus.current = null;
    setBlocks((bs) =>
      bs.map((x) => {
        if (x.id !== b.id) return x;
        const next: DashboardBlock = { ...x, ...(change.span ? { span: change.span } : {}) };
        if (change.height) {
          if (x.kind === 'chart') {
            const spec = readChartSpec(doc, x.spec);
            next.spec = { ...spec, style: { ...spec.style, height: change.height } };
          } else next.height = change.height;
        }
        return next;
      }),
    );
    say({ index, span: change.span ?? b.span, height: change.height ?? heightOf(b) });
  };

  const saveView = (filter: FilterNode, name: string) => {
    const made = addView(doc, name, 'grid');
    update(() => setViewFilter(made.doc, made.id, filter));
    onOpenView(made.id);
  };
  const gear = (b: DashboardBlock, label: string) => (
    <button type="button" aria-label={label} aria-expanded={settingsBlockId === b.id} className={`${ICON_BTN} ${settingsBlockId === b.id ? 'bg-[var(--active)] !text-[var(--ink)]' : ''}`} data-testid="block-settings" onClick={() => toggleSettings({ kind: 'block', viewId: view.id, blockId: b.id })}>
      <Settings2 className="h-4 w-4" aria-hidden="true" />
    </button>
  );
  const baseFilterOf = (b: DashboardBlock): FilterNode | undefined => (b.useFilter ? { all: [view.filter, liveBar] } : view.filter);

  const body = (b: DashboardBlock): ReactNode => {
    switch (b.kind) {
      case 'text':
        return layout ? (
          <textarea aria-label="Note" value={b.text ?? ''} onChange={(e) => patchBlock(b.id, { text: e.target.value })} placeholder="Write a note" style={{ minHeight: BLOCK_HEIGHTS[b.height] }} className="w-full resize-y bg-transparent pt-5 text-[14px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-2)]" />
        ) : (
          <p className="whitespace-pre-wrap text-[14px] text-[var(--ink)]">{b.text}</p>
        );
      case 'slice':
        return <SliceBlock baseId={baseId} doc={doc} block={b} barFilter={b.useFilter ? liveBar : undefined} height={BLOCK_HEIGHTS[b.height]} onOpenRow={onOpenRow} />;
      case 'pivot':
        return (
          <PivotBlock
            baseId={baseId}
            doc={doc}
            spec={b.spec}
            baseFilter={baseFilterOf(b)}
            refreshKey={`${rowsKey}:${reload}`}
            height={BLOCK_HEIGHTS[b.height]}
            onDrill={setDrill}
            settings={layout ? gear(b, 'Pivot settings') : null}
          />
        );
      case 'image':
        return <ImageBlock block={b} height={BLOCK_HEIGHTS[b.height]} editable={layout} onChange={(patch) => patchBlock(b.id, patch)} />;
      case 'chart':
        return (
          <BlockChart
            baseId={baseId}
            doc={doc}
            block={b}
            baseFilter={baseFilterOf(b)}
            search={search}
            refreshKey={`${rowsKey}:${reload}`}
            onDrill={setDrill}
            onSpec={editable ? (fn) => patchBlock(b.id, { spec: fn(readChartSpec(doc, b.spec)) }) : undefined}
            clean={!layout}
            settings={layout ? gear(b, 'Chart settings') : null}
          />
        );
    }
  };

  const extraOf = (b: DashboardBlock): ReactNode => {
    if (b.kind !== 'slice') return null;
    const views = sliceViews(doc);
    return (
      <>
        <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
          View
          <Select aria-label="Slice view" value={b.viewId ?? ''} onChange={(v) => patchBlock(b.id, { viewId: v })} className={`${SELECT} max-w-[140px]`}>
            <Select.Option value="">Choose a view</Select.Option>
            {views.map((v) => (
              <Select.Option key={v.id} value={v.id}>
                {v.name}
              </Select.Option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
          Rows
          <Select aria-label="Slice rows" value={b.limit ?? 10} onChange={(v) => patchBlock(b.id, { limit: Number(v) })} className={SELECT}>
            {SLICE_LIMITS.map((n) => (
              <Select.Option key={n} value={n}>
                {n}
              </Select.Option>
            ))}
          </Select>
        </label>
      </>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden" data-testid="dashboard-view">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {rf ? <RangeControl value={range} onChange={setRange} /> : null}
          {pf ? <PickMenu field={pf} value={pickValue} onChange={setPickValue} /> : null}
          <span className="flex-1" />
          {recordCount !== undefined ? (
            <span className="text-[12.5px] text-[var(--ink-2)]" data-testid="dashboard-live">
              Updated live from {recordCount.toLocaleString()} {recordCount === 1 ? 'record' : 'records'}
            </span>
          ) : null}
          <button type="button" aria-label="Refresh all charts" className={ICON_BTN} onClick={() => setReload((n) => n + 1)}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {layout ? (
          <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="dashboard-edit-tools">
            <button type="button" data-testid="dashboard-add-chart" onClick={() => addBlock(blank('chart', { spec: defaultChartSpec(doc) }))} className={`${ADD_BTN} !text-[var(--coral-ink)] hover:!bg-[var(--coral-soft)]`}>
              <ChartColumn className="h-4 w-4" aria-hidden="true" />
              Add chart
            </button>
            <button type="button" data-testid="dashboard-add-template" aria-haspopup="dialog" onClick={(e) => setTemplates(anchorOf(e.currentTarget))} className={ADD_BTN}>
              <LayoutTemplate className="h-4 w-4" aria-hidden="true" />
              From a template
            </button>
            <button type="button" data-testid="dashboard-add-pivot" onClick={() => addBlock(blank('pivot', { span: 2, spec: defaultPivotSpec(doc) }))} className={ADD_BTN}>
              <Grid3x3 className="h-4 w-4" aria-hidden="true" />
              Add pivot
            </button>
            <button type="button" data-testid="dashboard-add-slice" onClick={() => addBlock(blank('slice', { span: 2, viewId: sliceViews(doc)[0]?.id ?? '' }))} className={ADD_BTN}>
              <Table2 className="h-4 w-4" aria-hidden="true" />
              Add grid slice
            </button>
            <button type="button" data-testid="dashboard-add-image" onClick={() => addBlock(blank('image'))} className={ADD_BTN}>
              <ImageIcon className="h-4 w-4" aria-hidden="true" />
              Add image
            </button>
            <button type="button" data-testid="dashboard-add-text" onClick={() => addBlock(blank('text'))} className={ADD_BTN}>
              <StickyNote className="h-4 w-4" aria-hidden="true" />
              Add text
            </button>
            <span className="flex-1" />
            <ControlFields doc={doc} range={rf?.id ?? ''} pick={pf?.id ?? ''} onRange={(id) => update((d) => setViewConfig(d, view.id, { rangeField: id }))} onPick={(id) => update((d) => setViewConfig(d, view.id, { pickField: id }))} />
          </div>
        ) : null}
        <DashboardFilterBar doc={doc} filter={bar} onChange={setBar} saved={editable} editing={layout} />
        <p role="status" aria-live="polite" className="sr-only" data-testid="dashboard-announce">
          {announcement}
        </p>
        {blocks.length === 0 ? (
          <EmptyState kind="clear" testId="dashboard-empty" title="An empty dashboard">
            Use Edit layout in the bar to add a chart, a pivot, a grid slice, an image or a note.
          </EmptyState>
        ) : (
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-3" data-testid="dashboard-grid">
            {blocks.map((b, i) => (
              <BlockFrame
                key={b.id}
                block={b}
                height={heightOf(b)}
                index={i}
                count={blocks.length}
                editable={layout}
                current={settingsBlockId === b.id}
                dragId={dragId}
                onDragId={setDragId}
                onDropOn={(from, to) => {
                  setDragId(null);
                  refocus.current = from;
                  setBlocks((bs) => moveTo(bs, from, to));
                  setAnnouncement(`Moved block ${blocks.findIndex((x) => x.id === from) + 1} to position ${i + 1} of ${blocks.length}`);
                }}
                onMove={(by) => move(b.id, by)}
                onResize={(change) => resize(b, change)}
                onToggleFilter={(on) => patchBlock(b.id, { useFilter: on })}
                onRemove={() => setBlocks((bs) => bs.filter((x) => x.id !== b.id))}
                extra={extraOf(b)}
              >
                {body(b)}
              </BlockFrame>
            ))}
          </div>
        )}
      </div>
      {drill ? <DrillPanel key={JSON.stringify(drill.filter)} baseId={baseId} workspace={workspace} doc={doc} drill={drill} onClose={() => setDrill(null)} onOpenRow={onOpenRow} onSaveView={editable ? saveView : undefined} /> : null}
      {templates ? (
        <FloatingPanel anchor={templates} onClose={() => setTemplates(null)} label="Chart templates">
          <ChartTemplateList
            doc={doc}
            onPick={(spec) => {
              setTemplates(null);
              addBlock(blank('chart', { spec, span: spec.type === 'number' ? 1 : 2 }));
            }}
          />
        </FloatingPanel>
      ) : null}
    </div>
  );
}

function BlockChart({ baseId, doc, block, baseFilter, search, refreshKey, onDrill, onSpec, settings, clean }: { clean: boolean; baseId: string; doc: BaseDoc; block: DashboardBlock; baseFilter: FilterNode | undefined; search: string; refreshKey: string; onDrill: (d: Drill) => void; onSpec?: (fn: (s: ChartSpec) => ChartSpec) => void; settings: ReactNode }) {
  const spec = useMemo(() => readChartSpec(doc, block.spec), [doc, block.spec]);
  return <ChartPanel baseId={baseId} doc={doc} spec={spec} baseFilter={baseFilter} search={search} refreshKey={refreshKey} onSpecChange={onSpec} onDrill={onDrill} toolbar={settings} name={spec.title || 'Chart'} clean={clean} />;
}
