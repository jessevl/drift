/**
 * @file BaseEmbed.tsx
 * @description A base embedded in a page: a live view (grid, board, calendar, chart, dashboard or pivot) with a collapsed toolbar (view picker, search, filter, sort, fields, add record, height), editable in place. Filter, sort and hidden-field changes are overrides stored in the embed block only; they never change the base's own views. A missing base shows a message; a trashed one says so.
 * Used by: the embed slot of the `base` type (the page editor's item embed, `/base`).
 *
 * The embed block keeps `{ viewId, height, overrides: { filter, sorts, hiddenFields } }` in its props. It reads rows through
 * the same `useBaseRows` hook as the full view and shows them in the same grid, so an edit here is an edit of the base.
 */
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { ArrowUpDown, Columns3, Filter, Plus, Search } from '@/items/icons/lucide';
import { useRouter } from '@tanstack/react-router';
import type { EmbedControls } from '@/items/registry';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { filterCount } from '@/items/bases/evaluate';
import type { FieldDef, FilterNode, SortSpec, ViewDef } from '@/items/bases/types';
import { useBaseDoc, useBaseDocStore } from '@/stores/baseDocStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useBaseRows } from '@/stores/useBaseRows';
import { addOption, addOptions, viewFieldIds } from './docOps';
import { Grid } from './grid/Grid';
import { CalendarView } from './views/CalendarView';
import { FormView } from './views/FormView';
import { GalleryView } from './views/GalleryView';
import { KanbanView } from './views/KanbanView';
import { TimelineView } from './views/TimelineView';
import type { ViewSurfaceProps } from './views/types';
import type { Selection } from './grid/selection';
import { useRowActions } from './grid/useRowActions';
import { FieldsListPanel } from './panels/FieldsListPanel';
import { FilterPanel } from './panels/FilterPanel';
import { SortPanel } from './panels/SortGroupPanel';
import { baseRowCount, rowCountLabel } from './rowCount';
import { Select } from '@frameer/components/ui';

const ChartView = lazy(() => import('./charts/ChartView').then((m) => ({ default: m.ChartView })));
const DashboardView = lazy(() => import('./charts/DashboardView').then((m) => ({ default: m.DashboardView })));
const PivotView = lazy(() => import('./pivot/PivotView').then((m) => ({ default: m.PivotView })));

/** What an embed overrides on top of its view. */
export interface EmbedOverrides {
  filter?: FilterNode;
  sorts?: SortSpec[];
  hiddenFields?: string[];
}

const HEIGHTS = { S: 240, M: 360, L: 520 } as const;
const DEFAULT_HEIGHT = 360;
const BUTTON = 'flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

function overridesOf(value: unknown): EmbedOverrides {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as EmbedOverrides) : {};
}

export function BaseEmbed({ itemId, embed }: { itemId: string; embed?: EmbedControls }) {
  const router = useRouter();
  const item = useItemsStore((s) => s.byId[itemId]);
  const doc = useBaseDoc(itemId);
  const actions = useRowActions(itemId);
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [panel, setPanel] = useState<{ kind: 'filter' | 'sort' | 'fields'; anchor: PanelAnchor } | null>(null);

  const readOnly = embed?.readOnly ?? false;
  const wantedView = typeof embed?.props.viewId === 'string' ? embed.props.viewId : '';
  const viewId = doc && doc.views[wantedView] ? wantedView : (doc?.viewOrder[0] ?? '');
  const baseView = doc?.views[viewId];
  const rawOverrides = embed?.props.overrides;
  const overrides = useMemo(() => overridesOf(rawOverrides), [rawOverrides]);
  const height = typeof embed?.props.height === 'number' ? embed.props.height : DEFAULT_HEIGHT;

  // The view the embed shows: the base's view with this block's overrides on top. Never written back.
  const view = useMemo<ViewDef | undefined>(() => {
    if (!baseView) return undefined;
    const hidden = new Set(overrides.hiddenFields ?? []);
    const fields = [...baseView.fields.filter((f) => !hidden.has(f.id)), ...[...hidden].filter((id) => !baseView.fields.some((f) => f.id === id)).map((id) => ({ id }))].map((f) => (hidden.has(f.id) ? { ...f, hidden: true } : f));
    return { ...baseView, filter: overrides.filter ?? baseView.filter, sorts: overrides.sorts ?? baseView.sorts, fields };
  }, [baseView, overrides]);

  const request = useMemo(() => ({ viewId, filter: view?.filter, sorts: view?.sorts, search }), [viewId, view?.filter, view?.sorts, search]);
  const source = useBaseRows(itemId, item?.workspace, baseRowCount(item), request);
  const fields = useMemo<FieldDef[]>(() => (doc && view ? viewFieldIds(doc, view).flatMap((id) => (doc.fields[id] ? [doc.fields[id]] : [])) : []), [doc, view]);

  const byId = useMemo(() => new Map(source.rows.map((r) => [r.id, r])), [source.rows]);
  const setOverrides = useCallback((next: EmbedOverrides) => embed?.update({ overrides: next }), [embed]);
  const open = useCallback((rowId?: string) => router.history.push(`/i/${itemId}${rowId ? `?row=${encodeURIComponent(rowId)}` : ''}`), [router, itemId]);

  if (!item || item.deleted) {
    return <p data-testid="base-embed-gone" className="px-3 py-3 text-sm italic text-[var(--ink-2)]">{item ? 'This base is in the Trash.' : 'This base is not available.'}</p>;
  }
  if (!doc || !view) return <p className="px-3 py-3 text-sm text-[var(--ink-2)]">Opening…</p>;

  // View settings (calendar layout, card order, form questions) belong to the base's own view: an embed never writes them.
  const surface: ViewSurfaceProps = { doc, view, fields, rows: source.rows, byId, actions, readOnly, hasMore: source.hasMore, onLoadMore: source.loadMore, onExpand: open, update: () => undefined };
  const filters = filterCount(view.filter);
  const show = (kind: 'filter' | 'sort' | 'fields') => (event: React.MouseEvent<HTMLButtonElement>) => setPanel({ kind, anchor: anchorOf(event.currentTarget) });
  const hiddenCount = overrides.hiddenFields?.length ?? 0;

  return (
    <div data-testid="base-embed" className="flex flex-col">
      <div role="toolbar" aria-label="Base embed tools" className="flex flex-wrap items-center gap-1 border-b border-[var(--line)] px-2 py-1">
        <Select
          aria-label="View"
          value={viewId}
          onChange={(v) => embed?.update({ viewId: v, overrides: {} })}
          disabled={readOnly || doc.viewOrder.length < 2}
          className="h-7 max-w-[150px] rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[12.5px] text-[var(--ink)]"
        >
          {doc.viewOrder.map((id) => (
            <Select.Option key={id} value={id}>
              {doc.views[id]?.name}
            </Select.Option>
          ))}
        </Select>
        <button type="button" className={`${BUTTON} ${filters > 0 ? 'text-[var(--coral-ink)]' : ''}`} onClick={show('filter')} aria-haspopup="dialog" data-testid="embed-filter">
          <Filter className="h-3.5 w-3.5" aria-hidden="true" />
          Filter{filters > 0 ? ` (${filters})` : ''}
        </button>
        <button type="button" className={`${BUTTON} ${view.sorts.length > 0 ? 'text-[var(--coral-ink)]' : ''}`} onClick={show('sort')} aria-haspopup="dialog" data-testid="embed-sort">
          <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
          Sort{view.sorts.length > 0 ? ` (${view.sorts.length})` : ''}
        </button>
        <button type="button" className={BUTTON} onClick={show('fields')} aria-haspopup="dialog" data-testid="embed-fields">
          <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
          Fields{hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ''}
        </button>
        <label className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[var(--ink-2)] focus-within:bg-[var(--hover)]">
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search the embedded base" className="w-24 bg-transparent text-[12.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]" />
        </label>
        <span className="flex-1" />
        {!readOnly ? (
          <>
            <Select aria-label="Embed height" value={Object.entries(HEIGHTS).find(([, h]) => h === height)?.[0] ?? 'M'} onChange={(v) => embed?.update({ height: HEIGHTS[v as keyof typeof HEIGHTS] ?? DEFAULT_HEIGHT })} className="h-7 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1 text-[12.5px] text-[var(--ink-2)]">
              {Object.keys(HEIGHTS).map((k) => (
                <Select.Option key={k} value={k}>
                  {k}
                </Select.Option>
              ))}
            </Select>
            <button type="button" className={`${BUTTON} text-[var(--coral-ink)]`} onClick={() => void actions.addRow()} data-testid="embed-add-row">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Record
            </button>
          </>
        ) : null}
      </div>

      <div style={{ height }} className="relative flex min-h-0 flex-col overflow-hidden">
        {source.status === 'error' ? <p role="alert" className="p-3 text-sm text-[var(--ink-2)]">Could not open this base. {source.error}</p> : null}
        {source.status === 'loading' ? <p className="p-3 text-sm text-[var(--ink-2)]">Opening…</p> : null}
        {source.status === 'ready' ? (
          source.rows.length === 0 && !source.hasMore && (view.type === 'grid' || view.type === 'gallery') ? (
            <p className="p-3 text-sm text-[var(--ink-2)]">{search || filters > 0 ? 'No rows match.' : 'No rows yet.'}</p>
          ) : view.type === 'kanban' ? (
            <KanbanView {...surface} />
          ) : view.type === 'gallery' ? (
            <GalleryView {...surface} />
          ) : view.type === 'calendar' ? (
            <CalendarView {...surface} />
          ) : view.type === 'timeline' ? (
            <TimelineView {...surface} />
          ) : view.type === 'chart' || view.type === 'dashboard' ? (
            <Suspense fallback={<p className="p-3 text-sm text-[var(--ink-2)]">Loading charts…</p>}>
              {view.type === 'chart' ? (
                <ChartView baseId={itemId} workspace={item.workspace} doc={doc} view={view} search={search} rowsKey={`${source.rows.length}:${source.total}`} editable={false} update={() => undefined} onOpenRow={open} onOpenView={() => undefined} />
              ) : (
                <DashboardView baseId={itemId} workspace={item.workspace} doc={doc} view={view} search={search} rowsKey={`${source.rows.length}:${source.total}`} editable={false} update={() => undefined} onOpenRow={open} onOpenView={() => undefined} />
              )}
            </Suspense>
          ) : view.type === 'pivot' ? (
            <Suspense fallback={<p className="p-3 text-sm text-[var(--ink-2)]">Loading the pivot…</p>}>
              <PivotView baseId={itemId} workspace={item.workspace} doc={doc} view={view} search={search} rowsKey={`${source.rows.length}:${source.total}`} editable={false} update={() => undefined} onOpenRow={open} onOpenView={() => undefined} />
            </Suspense>
          ) : view.type === 'form' ? (
            <FormView {...surface} baseId={itemId} workspace={item.workspace} />
          ) : (
            <Grid
              doc={doc}
              view={view}
              fields={fields}
              rows={source.rows}
              actions={actions}
              readOnly={readOnly}
              hasMore={source.hasMore}
              onLoadMore={source.loadMore}
              selection={selection}
              onSelectionChange={setSelection}
              onExpand={open}
              onFieldMenu={() => undefined}
              onEditField={() => open()}
              onAddField={() => open()}
              onCreateOption={(fieldId, name) => {
                const next = addOption(doc, fieldId, name);
                void useBaseDocStore.getState().update(itemId, () => next.doc);
                return next.id;
              }}
              onCreateOptions={(missing) => {
                void useBaseDocStore.getState().update(itemId, (d) => [...missing.entries()].reduce((acc, [fieldId, names]) => addOptions(acc, fieldId, names), d));
                return useBaseDocStore.getState().docs[itemId]?.fields ?? {};
              }}
              onResizeColumn={() => undefined}
              onMoveField={() => undefined}
              collapsedGroups={collapsed}
              onToggleGroup={(id) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
              onAggregate={() => undefined}
            />
          )
        ) : null}
      </div>
      <div className="flex items-center gap-2 border-t border-[var(--line)] px-3 py-1 text-xs text-[var(--ink-2)]">
        <span>{rowCountLabel(source.total, source.capped)}</span>
        <span className="flex-1" />
        <button type="button" onClick={() => open()} className="rounded font-medium text-[var(--coral-ink)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          Open the base
        </button>
      </div>

      {panel ? (
        <FloatingPanel anchor={panel.anchor} onClose={() => setPanel(null)} label={`${panel.kind} panel`} className="max-h-[70vh] !max-w-none overflow-y-auto">
          {panel.kind === 'filter' ? <FilterPanel doc={doc} filter={view.filter} onChange={(next) => setOverrides({ ...overrides, filter: next })} /> : null}
          {panel.kind === 'sort' ? <SortPanel doc={doc} items={view.sorts} onChange={(next) => setOverrides({ ...overrides, sorts: next })} /> : null}
          {panel.kind === 'fields' ? (
            <div className="w-64 p-2">
              <FieldsListPanel
                doc={doc}
                view={view}
                onToggle={(id, hidden) => {
                  const set = new Set(overrides.hiddenFields ?? []);
                  if (hidden) set.add(id);
                  else set.delete(id);
                  setOverrides({ ...overrides, hiddenFields: [...set] });
                }}
              />
            </div>
          ) : null}
        </FloatingPanel>
      ) : null}
    </div>
  );
}
