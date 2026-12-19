/**
 * @file PivotView.tsx
 * @description The pivot view of a base: the pivot table of the view's `config.pivot` under a toolbar (Settings, which opens the pivot's settings in the base's side panel, "show as", view as a flat table, XLSX export), the note on keys folded into "Other" or cells past the cap, and the drill-down side panel of a cell with "Save as grid view". All of it is computed by the server, so a pivot of a base too big for the device works. A locked view keeps its settings; collapsing a group is then the reader's own. It also renders in the `/base` embed and as a dashboard block (read-only, without the toolbar's settings). This module loads as its own lazy chunk.
 * Used by: the base view, the base embed (lazy) and the dashboard's pivot block.
 */
import { useCallback, useMemo, useState } from 'react';
import { Download, Settings2, Table2 } from '@/items/icons/lucide';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { Select } from '@frameer/components/ui';
import type { BaseDoc, FilterNode, ViewDef } from '@/items/bases/types';
import { addView, setViewFilter } from '../docOps';
import { changeViewPivot } from '../panel/settingsOps';
import { toggleSettings, useSettingsShown } from '../panel/showSettings';
import type { Drill } from '../charts/ChartPanel';
import { DrillPanel } from '../charts/DrillPanel';
import { exportPivotXlsx } from '../transfer/exportXlsx';
import { buildPivotModel, cellTitle, type PivotColumn, type PivotLine, type PivotModel } from './pivotModel';
import { defaultPivotSpec, readPivotSpec, type PivotShow, type PivotSpec } from './pivotSpec';
import { PivotTable } from './PivotTable';
import { usePivotData } from './usePivotData';

const BTN = 'flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40';
const SELECT = 'h-7 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1 text-[12.5px] text-[var(--ink)]';
const FLAT_LIMIT = 2000;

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
  onOpenView: (viewId: string) => void;
}

export function PivotView({ baseId, workspace, doc, view, search, rowsKey, editable, update, onOpenRow, onOpenView }: Props) {
  const stored = view.config.pivot;
  const saved = useMemo(() => (stored === undefined ? defaultPivotSpec(doc) : readPivotSpec(doc, stored)), [stored, doc]);
  const locked = view.locked === true;
  // A reader (or a locked view) collapses groups and picks "show as" for the visit only.
  const [local, setLocal] = useState<{ collapsed?: string[]; show?: PivotShow }>({});
  const spec = useMemo<PivotSpec>(() => ({ ...saved, collapsed: local.collapsed ?? saved.collapsed, show: local.show ?? saved.show }), [saved, local]);
  const settingsOpen = useSettingsShown({ kind: 'view', viewId: view.id });
  const [drill, setDrill] = useState<Drill | null>(null);
  const [flat, setFlat] = useState(false);
  const [note, setNote] = useState('');
  const canEdit = editable && !locked;

  const change = useCallback(
    (fn: (s: PivotSpec) => PivotSpec) => {
      setLocal({});
      update((d) => changeViewPivot(d, view.id, fn));
    },
    [update, view.id],
  );

  const data = usePivotData(baseId, doc, spec, view.filter, search, rowsKey);
  const model = useMemo(() => (data.result ? buildPivotModel(doc, spec, data.result) : null), [doc, spec, data.result]);
  const name = view.name;

  const openCell = (line: PivotLine, column: PivotColumn) => {
    if (!model || !data.result) return;
    const filter = model.drill(line, column);
    if (!filter) return;
    setDrill({ filter: { all: [view.filter, filter] }, title: cellTitle(doc, spec, data.result, line, column) });
  };
  const toggle = (group: string) => {
    const next = spec.collapsed.includes(group) ? spec.collapsed.filter((g) => g !== group) : [...spec.collapsed, group];
    if (canEdit) change((s) => ({ ...s, collapsed: next }));
    else setLocal((l) => ({ ...l, collapsed: next }));
  };
  const setShow = (show: PivotShow) => (canEdit ? change((s) => ({ ...s, show })) : setLocal((l) => ({ ...l, show })));
  const saveView = (filter: FilterNode, title: string) => {
    const made = addView(doc, title, 'grid');
    update(() => setViewFilter(made.doc, made.id, filter));
    onOpenView(made.id);
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden" data-testid="pivot-view">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div role="toolbar" aria-label="Pivot tools" className="flex flex-wrap items-center gap-1.5 border-b border-[var(--line)] px-3 py-1.5">
          {canEdit ? (
            <button type="button" aria-expanded={settingsOpen} data-testid="pivot-settings-button" onClick={() => toggleSettings({ kind: 'view', viewId: view.id })} className={`${BTN} ${settingsOpen ? 'bg-[var(--active)] !text-[var(--ink)]' : ''}`}>
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              Settings
            </button>
          ) : null}
          <label className="flex items-center gap-1 text-[12.5px] text-[var(--ink-2)]">
            Show as
            <Select aria-label="Show values as" value={spec.show} onChange={(v) => setShow(v as PivotShow)} className={SELECT}>
              <Select.Option value="value">Value</Select.Option>
              <Select.Option value="row">% of row</Select.Option>
              <Select.Option value="col">% of column</Select.Option>
              <Select.Option value="total">% of total</Select.Option>
            </Select>
          </label>
          <span className="flex-1" />
          <button type="button" aria-pressed={flat} onClick={() => setFlat((f) => !f)} className={BTN} data-testid="pivot-flat">
            <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
            {flat ? 'View as pivot' : 'View as table'}
          </button>
          <button
            type="button"
            disabled={!model}
            data-testid="pivot-export"
            onClick={() => {
              if (!model) return;
              exportPivotXlsx(name, doc, spec, model).then(
                (r) => setNote(r.notes.join(' ')),
                (err: unknown) => setNote(err instanceof Error ? err.message : 'The export failed.'),
              );
            }}
            className={BTN}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export XLSX
          </button>
        </div>
        {body()}
        {model && (model.notes.length > 0 || note) ? (
          <p role="status" className="border-t border-[var(--line)] px-3 py-1.5 text-xs text-[var(--ink-2)]" data-testid="pivot-note">
            {[...model.notes, note].filter(Boolean).join(' ')}
          </p>
        ) : null}
      </div>
      {drill ? <DrillPanel key={JSON.stringify(drill.filter)} baseId={baseId} workspace={workspace} doc={doc} drill={drill} onClose={() => setDrill(null)} onOpenRow={onOpenRow} onSaveView={editable ? saveView : undefined} /> : null}
    </div>
  );

  function body() {
    if (spec.rows.length + spec.cols.length === 0) {
      return (
        <EmptyState kind="clear" testId="pivot-empty">
          {canEdit ? 'Open Settings to choose the rows and columns of the pivot.' : 'This pivot has no rows or columns yet.'}
        </EmptyState>
      );
    }
    if (data.status === 'error') return <p role="alert" className="p-4 text-sm text-[var(--ink-2)]">{data.error}</p>;
    if (!model) return <p className="p-4 text-sm text-[var(--ink-2)]">Loading the pivot…</p>;
    if (model.empty) return <p className="p-4 text-sm text-[var(--ink-2)]">No rows match.</p>;
    return flat ? <FlatTable model={model} label={name} /> : <PivotTable model={model} label={name} onCell={openCell} onToggleGroup={toggle} />;
  }
}

/** The pivot as a plain table, one row per line, for reading and copying (the first 2,000 lines). */
function FlatTable({ model, label }: { model: PivotModel; label: string }) {
  const heads = model.columns.map((_, i) => model.headers.map((level) => level.find((h) => i >= h.start && i < h.start + h.span)?.label ?? '').filter(Boolean).join(' · '));
  const lines = model.lines.slice(0, FLAT_LIMIT);
  return (
    <div className="min-h-0 flex-1 overflow-auto" data-testid="pivot-flat-table">
      <table className="w-full border-collapse text-[13px]">
        <caption className="sr-only">{label}</caption>
        <thead className="sticky top-0 bg-[var(--paper-2)] text-left text-xs text-[var(--ink-2)]">
          <tr>
            {(model.rowNames.length > 0 ? model.rowNames : ['']).map((n, i) => (
              <th key={`r${i}`} scope="col" className="border-b border-[var(--line)] px-2 py-1.5 font-semibold">
                {n}
              </th>
            ))}
            {heads.map((h, i) => (
              <th key={model.columns[i]?.id ?? i} scope="col" className="border-b border-[var(--line)] px-2 py-1.5 text-right font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id} className={line.kind === 'leaf' ? '' : 'font-semibold'}>
              {(model.rowNames.length > 0 ? model.rowNames : ['']).map((_, i) => (
                <th key={i} scope="row" className="border-b border-[var(--line)] px-2 py-1.5 text-left font-normal text-[var(--ink)]">
                  {line.labels[i] ?? ''}
                </th>
              ))}
              {model.columns.map((column) => (
                <td key={column.id} className="border-b border-[var(--line)] px-2 py-1.5 text-right tabular-nums text-[var(--ink)]">
                  {model.cell(line, column).text}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {model.lines.length > FLAT_LIMIT ? <p className="p-2 text-xs text-[var(--ink-2)]">The first {FLAT_LIMIT.toLocaleString()} lines show; export XLSX for all of them.</p> : null}
    </div>
  );
}
