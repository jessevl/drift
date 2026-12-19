/**
 * @file BaseView.tsx
 * @description The view of a `.dbase` file at `/i/$id`: the title row (icon, name, description, view tabs), the toolbar with its formula bar, the grid (or cards on a phone) with the small menu of its column headers, and the status bar. Records, fields and a view's settings open in the side panel (baseRecordStore). View settings (filter, sorts, groups, hidden fields, row height) are saved in the base's document, per view; the search text is local.
 * Used by: the item view slot of the `base` type (`/i/$id`).
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { Check, MoreHorizontal, Pencil, Share2 } from '@/items/icons/lucide';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { useCommentCountsStore } from '@/stores/commentCountsStore';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import type { PanelAnchor } from '@/items/ui/anchor';
import { cellOf, filterCount } from '@/items/bases/evaluate';
import { type BaseDoc, type FieldDef, type FilterNode, type ViewType } from '@/items/bases/types';
import { installCellNames } from '@/items/bases/cellNames';
import { operatorsFor } from '@/items/bases/filterOps';
import { useBaseDoc, useBaseDocStore } from '@/stores/baseDocStore';
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { useBaseRows } from '@/stores/useBaseRows';
import { useBaseRowsStore } from '@/stores/baseRowsStore';
import { useStageText } from '@/stores/stageStatsStore';
import { BaseToolbar } from './BaseToolbar';
import { barContent } from './formulaBarContent';
import { shiftSelection } from './windowSelection';
import { CalendarView } from './views/CalendarView';
import { FormView } from './views/FormView';
import { GalleryView } from './views/GalleryView';
import { KanbanView } from './views/KanbanView';
import { TimelineView } from './views/TimelineView';
import type { ViewSurfaceProps } from './views/types';
import { MobileCards } from './MobileCards';
import { BaseHeader } from './BaseHeader';
import { ViewTabs } from './ViewTabs';
import { setViewLocked } from '@/items/bases/locks';
import { addOption, addOptions, baseDescription, setDescription, addView, deleteField, deleteView, duplicateField, duplicateView, moveFieldBefore, moveView, renameField, renameView, setViewConfig, setViewField, setViewFilter, setViewSorts, viewFieldIds } from './docOps';
import { showField } from './panel/showField';
import { FieldMenu } from './grid/FieldMenu';
import { Grid } from './grid/Grid';
import { useServerAggregates } from './grid/serverAggregates';
import { windowGroupBy } from './grid/windowGroups';
import { gridFieldOrder, isPinned } from './grid/columns';
import { rangeOf, rangesOf, type Selection } from './grid/selection';
import { buildTree, hasSubRows, windowTree } from './grid/treeModel';
import { useRowActions } from './grid/useRowActions';
import { baseRowCount, baseStatusText } from './rowCount';
import { StatusBar } from './StatusBar';

// Clipboard text, exports and every cell text name members, related rows and links (format.ts).
installCellNames();

/** The view a person last had open in a base is remembered on this device only. */
const lastViewKey = (baseId: string) => `drift:base-view:${baseId}`;
function readLastView(baseId: string): string | null {
  try {
    return localStorage.getItem(lastViewKey(baseId));
  } catch {
    return null;
  }
}

const ChartView = lazy(() => import('./charts/ChartView').then((m) => ({ default: m.ChartView })));
const DashboardView = lazy(() => import('./charts/DashboardView').then((m) => ({ default: m.DashboardView })));
const PivotView = lazy(() => import('./pivot/PivotView').then((m) => ({ default: m.PivotView })));

/** A cheap fingerprint of the loaded rows, so charts refetch when a row changes. */
function rowsFingerprint(rows: { updated: string }[]): string {
  let latest = '';
  for (const r of rows) if (r.updated > latest) latest = r.updated;
  return `${rows.length}:${latest}`;
}

const VIEW_LABELS: Record<ViewType, string> = { grid: 'Grid', kanban: 'Kanban', gallery: 'Gallery', calendar: 'Calendar', timeline: 'Timeline', form: 'Form', chart: 'Chart', dashboard: 'Dashboard', pivot: 'Pivot' };

export function BaseView({ itemId }: { itemId: string }) {
  const item = useItemsStore((s) => s.byId[itemId]);
  const doc = useBaseDoc(itemId);
  const mobile = useIsMobile();
  const [activeView, setActiveViewState] = useState<string | null>(() => readLastView(itemId));
  const setActiveView = useCallback(
    (id: string | null) => {
      setActiveViewState(id);
      try {
        if (id) localStorage.setItem(lastViewKey(itemId), id);
        else localStorage.removeItem(lastViewKey(itemId));
      } catch {
        // Private windows may refuse storage: the choice just is not remembered.
      }
    },
    [itemId],
  );
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  // The open record lives in the shell store: the side panel shows it, and the grid, cards and menus open it from here.
  const setExpanded = useCallback((rowId: string | null) => {
    useBaseRecordStore.getState().open(rowId);
    if (rowId) useNavigationStore.getState().setSidePanelOpen(true);
  }, []);
  // The small menu of a column header; everything with settings opens in the side panel (showField).
  const [fieldMenu, setFieldMenu] = useState<{ field: FieldDef; anchor: PanelAnchor } | null>(null);
  const actions = useRowActions(itemId);
  // Edit layout belongs to one dashboard view at a time: it is off again when another view is opened.
  const [layoutView, setLayoutView] = useState<string | null>(null);
  const viewKey = activeView && doc?.views[activeView] ? activeView : (doc?.viewOrder[0] ?? '');
  const onDashboard = doc?.views[viewKey]?.type === 'dashboard';
  const layoutEditing = onDashboard && layoutView === viewKey;
  // The docked bar carries Edit layout (on a dashboard), Share and More next to the breadcrumb; the title row below holds the rest.
  const tools = useMemo<StageTool[]>(
    () =>
      item
        ? [
            ...(onDashboard ? [{ id: 'edit-layout', label: layoutEditing ? 'Done' : 'Edit layout', icon: layoutEditing ? Check : Pencil, pill: true, active: layoutEditing, onClick: () => setLayoutView(layoutEditing ? null : viewKey) }] : []),
            { id: 'share', label: 'Share', icon: Share2, pill: true, onClick: () => useShareDialogStore.getState().open(item) },
            // Rename from the menu opens the title row's field.
            { id: 'more', label: 'More', icon: MoreHorizontal, onClick: (anchor) => useItemMenuStore.getState().open('menu', [item], anchor, { surface: 'header' }) },
          ]
        : [],
    [item, onDashboard, layoutEditing, viewKey],
  );
  useStageTools(tools);

  const viewId = activeView && doc?.views[activeView] ? activeView : (doc?.viewOrder[0] ?? '');
  const view = doc?.views[viewId];
  // A grouped grid of a base read in windows is ordered and counted by the server (windowGroups.ts); a base on the device ignores it.
  const groupBy = useMemo(() => windowGroupBy(doc, view), [doc, view]);
  const groupByKey = JSON.stringify(groupBy ?? null);
  // Parent-child rows show as a tree in a grid without groups; the other views show every row flat. A base read in
  // windows asks the server for the tree order without the collapsed subtrees (a base on the device lays it out here).
  const [collapsedRows, setCollapsedRows] = useState<ReadonlySet<string>>(new Set());
  const windowedBase = useBaseRowsStore((s) => s.bases[itemId]?.status === 'ready' && s.bases[itemId]?.complete === false);
  const treeRequest = windowedBase && view?.type === 'grid' && !mobile && view.groups.length === 0;
  const treeKey = treeRequest ? [...collapsedRows].sort().join(',') : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `groupByKey` stands for `groupBy`, `treeKey` for the collapsed rows
  const request = useMemo(() => ({ viewId, filter: view?.filter, sorts: view?.sorts, search, groupBy, ...(treeKey !== null ? { tree: { collapsed: treeKey ? treeKey.split(',') : [] } } : {}) }), [viewId, view?.filter, view?.sorts, search, groupByKey, treeKey]);
  // The desktop grid draws a window from its start, so a long scroll may drop the rows far behind it (a tree or groups
  // laid out from the loaded rows keep them all: the store checks those against the rows and the view).
  const source = useBaseRows(itemId, item?.workspace, baseRowCount(item), request, view?.type === 'grid' && !mobile && (view.groups.length === 0 || groupBy !== undefined));
  // Footers and group headers of a base read in windows count every row, not the loaded ones.
  const serverAggregates = useServerAggregates(itemId, doc, view, search, !source.complete && source.status === 'ready' && view?.type === 'grid', `${source.total}|${rowsFingerprint(source.rows)}`);
  // The row count lives in the stage's status line ("10 records · 2.7 KB · Synced"), not in a footer of its own.
  useStageText(item ? baseStatusText(source.total, item.size, source.capped) : null);
  // A grid shows its frozen columns first (columns.ts); the other views keep the schema order.
  const fields = useMemo(() => {
    if (!doc || !view) return [];
    const list = viewFieldIds(doc, view).flatMap((id) => (doc.fields[id] ? [doc.fields[id]] : []));
    return view.type === 'grid' ? gridFieldOrder(doc, view, list) : list;
  }, [doc, view]);
  const [filterRequest, setFilterRequest] = useState(0);
  // Collapsed groups are saved in the view; a locked view keeps them on this device for the session.
  const [localCollapsed, setLocalCollapsed] = useState<ReadonlySet<string>>(new Set());
  const savedCollapsed = view?.config.collapsedGroups;
  const collapsedGroups = useMemo<ReadonlySet<string>>(() => (view?.locked ? localCollapsed : new Set(Array.isArray(savedCollapsed) ? savedCollapsed.filter((k): k is string => typeof k === 'string') : [])), [view?.locked, localCollapsed, savedCollapsed]);
  const serverTree = source.tree;
  const treeOn = view?.type === 'grid' && view.groups.length === 0 && (serverTree !== null || hasSubRows(source.rows));
  const tree = useMemo(() => (!treeOn ? null : serverTree ? windowTree(source.rows, serverTree, collapsedRows) : buildTree(source.rows, collapsedRows)), [treeOn, serverTree, source.rows, collapsedRows]);
  const flatRows = source.rows;
  const rows = tree ? tree.rows : flatRows;
  // The selection counts from the window's first row: when the window moves (far rows dropped, a jump), it follows its lines.
  const [selectionStart, setSelectionStart] = useState(source.start);
  if (selectionStart !== source.start) {
    setSelectionStart(source.start);
    if (selection) setSelection(shiftSelection(selection, selectionStart, source.start));
  }
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  // The side panel reads the rows (for "4 of 10" and the arrows) from the shell store.
  useEffect(() => {
    useBaseRecordStore.getState().publish(itemId, rows);
  }, [itemId, rows]);
  // Settings belong to the view they were opened from: another view (a tab, a deleted view) closes them.
  useEffect(() => {
    const open = useBaseRecordStore.getState().settings;
    if (open && open.viewId !== viewId) useBaseRecordStore.getState().closeSettings();
  }, [viewId]);
  useEffect(() => {
    // A row deep link, /i/<id>?row=<rowId>, opens the record.
    const row = new URLSearchParams(window.location.search).get('row');
    if (row) setExpanded(row);
    return () => useBaseRecordStore.getState().release(itemId);
  }, [itemId, setExpanded]);

  // Every change of fields and views is a step of the undo history (useRowActions); `quiet` ones (collapsing a group) are not.
  const update = useCallback((change: (d: BaseDoc) => BaseDoc, label = 'Change the base') => actions.updateDoc(change, label), [actions]);
  const quiet = useCallback((change: (d: BaseDoc) => BaseDoc) => void useBaseDocStore.getState().update(itemId, change), [itemId]);
  useEffect(() => {
    if (item?.workspace) void usePeopleStore.getState().load(item.workspace);
  }, [item?.workspace]);
  // The open-comment badges of rows and cards, kept current by the base's comment topic.
  useEffect(() => useCommentCountsStore.getState().follow(itemId), [itemId]);
  // A new ?row= while the base stays open (a notification, a search result, a task's "From" link) opens that record.
  const locationSearch = useRouterState({ select: (s) => s.location.searchStr });
  useEffect(() => {
    const row = new URLSearchParams(locationSearch).get('row');
    if (row) setExpanded(row);
  }, [locationSearch, setExpanded]);
  const readOnly = false;

  const range = selection ? rangeOf(selection) : null;
  const selRow = selection ? rows[selection.focus.row] : undefined;
  const selField = selection ? fields[selection.focus.col] : undefined;
  // A whole column (a click on its header) does not bring up the formula bar: the grid would jump under the pointer
  // between the two clicks of a double click, which opens the field in the side panel.
  const wholeColumn = range !== null && rows.length > 1 && range.top === 0 && range.bottom === rows.length - 1 && range.left === range.right;

  const addRow = useCallback(async () => {
    const row = await actions.addRow();
    if (row) setSelection({ anchor: { row: rows.length, col: 0 }, focus: { row: rows.length, col: 0 } });
  }, [actions, rows.length]);

  if (!item || !doc || !view) return null;
  const windowedCards = source.complete ? undefined : { start: source.start, total: source.total, onJump: source.jumpTo, groups: source.groups, tree: serverTree !== null };
  const surface: ViewSurfaceProps = { doc, view, fields, rows: flatRows, byId, actions, readOnly, hasMore: source.hasMore, onLoadMore: source.loadMore, windowed: windowedCards, onExpand: setExpanded, update };
  const title = item.name.replace(/\.dbase$/i, '');
  const menuField = fieldMenu ? (doc.fields[fieldMenu.field.id] ?? fieldMenu.field) : null;
  /** Moves a field before another one (a dragged column or Fields list row). */
  function moveColumn(fieldId: string, beforeId: string | null) {
    update((d) => moveFieldBefore(d, fieldId, beforeId), 'Move field');
  }
  const deleteSelected = () => {
    if (!range) return;
    actions.deleteRows(rows.slice(range.top, range.bottom + 1).map((r) => r.id));
  };

  return (
    <section aria-labelledby="stage-title" data-testid="base-view" className="relative flex h-full min-h-0 flex-col gap-3 overflow-y-auto px-4 pb-[calc(var(--stage-bottom,0px)+1rem)] pt-[calc(var(--stage-top)+1.25rem)] md:px-8 [&>*]:flex-shrink-0 [scroll-padding-top:var(--stage-top)]" data-stage-scroll="">
      <BaseHeader item={item} description={baseDescription(doc)} readOnly={readOnly} onDescription={(text) => update((d) => setDescription(d, text))}>
        <div className="flex items-center gap-2">
          <ViewTabs
            doc={doc}
            activeId={viewId}
            readOnly={readOnly}
            onSelect={setActiveView}
            onAdd={(type: ViewType) => {
              const label = VIEW_LABELS[type];
              const next = addView(doc, doc.viewOrder.some((id) => doc.views[id]?.name === label) ? `${label} ${doc.viewOrder.length + 1}` : label, type);
              update(() => next.doc, 'Add view');
              setActiveView(next.id);
            }}
            onRename={(id, name) => update((d) => renameView(d, id, name), 'Rename view')}
            onDelete={(id) => {
              update((d) => deleteView(d, id), 'Delete view');
              if (id === viewId) setActiveView(null);
            }}
            onLock={(id, locked) => update((d) => setViewLocked(d, id, locked), locked ? 'Lock view' : 'Unlock view')}
            onDuplicate={(id) => {
              const next = duplicateView(doc, id);
              update(() => next.doc, 'Duplicate view');
              setActiveView(next.id);
            }}
            onMove={(id, index) => update((d) => moveView(d, id, index), 'Move view')}
          />
        </div>
      </BaseHeader>
      {/* A dashboard reads clean: its own range, pick and filter bar replace the toolbar. */}
      {view.type === 'dashboard' ? null : (
        <BaseToolbar
          baseId={itemId}
          name={title}
          recordCount={baseRowCount(item) || source.total}
          selectedField={wholeColumn ? undefined : selField}
          doc={doc}
          view={view}
          readOnly={readOnly}
          locked={view.locked === true}
          search={search}
          onSearch={setSearch}
          canUndo={actions.canUndo}
          canRedo={actions.canRedo}
          onUndo={actions.undo}
          onRedo={actions.redo}
          onAddRow={() => void addRow()}
          onDeleteRows={deleteSelected}
          hasRowSelection={range !== null}
          onExpand={() => selRow && setExpanded(selRow.id)}
          onUpdateDoc={update}
          workspace={item.workspace}
          reference={selField ? `${selField.name} · ${(selection?.focus.row ?? 0) + 1}` : null}
          content={selRow && selField ? barContent(doc, selRow, selField) : null}
          filterRequest={filterRequest}
        />
      )}

      {source.status === 'error' ? <p role="alert" className="text-sm text-[var(--ink-2)]">Could not open this base. {source.error}</p> : null}
      {source.status === 'loading' ? <p className="text-sm text-[var(--ink-2)]">Opening…</p> : null}
      {source.status === 'ready' ? (
        <div className={`relative flex min-h-[26rem] flex-1 flex-col overflow-hidden ${view.type === 'dashboard' ? '' : 'rounded-[var(--radius-list)] border border-[var(--line)]'}`}>
          {rows.length === 0 && !source.hasMore && (view.type === 'grid' || view.type === 'gallery') ? (
            <p className="p-6 text-sm text-[var(--ink-2)]" data-testid="base-empty">
              {search || filterCount(view.filter) > 0 ? 'No rows match.' : 'No rows yet. Use Record in the toolbar to add one.'}
            </p>
          ) : null}
          {view.type === 'kanban' ? <KanbanView {...surface} /> : null}
          {view.type === 'gallery' ? <GalleryView {...surface} /> : null}
          {view.type === 'calendar' ? <CalendarView {...surface} /> : null}
          {view.type === 'timeline' ? <TimelineView {...surface} /> : null}
          {view.type === 'chart' || view.type === 'dashboard' ? (
            <Suspense fallback={<p className="p-4 text-sm text-[var(--ink-2)]">Loading charts…</p>}>
              {view.type === 'chart' ? (
                <ChartView baseId={itemId} workspace={item.workspace} doc={doc} view={view} search={search} rowsKey={rowsFingerprint(flatRows)} editable={!readOnly} update={update} onOpenRow={setExpanded} onOpenView={setActiveView} />
              ) : (
                <DashboardView baseId={itemId} workspace={item.workspace} doc={doc} view={view} recordCount={baseRowCount(item) || source.total} search="" rowsKey={rowsFingerprint(flatRows)} editable={!readOnly} editing={layoutEditing} update={update} onOpenRow={setExpanded} onOpenView={setActiveView} />
              )}
            </Suspense>
          ) : null}
          {view.type === 'pivot' ? (
            <Suspense fallback={<p className="p-4 text-sm text-[var(--ink-2)]">Loading the pivot…</p>}>
              <PivotView baseId={itemId} workspace={item.workspace} doc={doc} view={view} search={search} rowsKey={rowsFingerprint(flatRows)} editable={!readOnly} update={update} onOpenRow={setExpanded} onOpenView={setActiveView} />
            </Suspense>
          ) : null}
          {view.type === 'form' ? <FormView {...surface} baseId={itemId} workspace={item.workspace} /> : null}
          {view.type === 'grid' && mobile ? <MobileCards doc={doc} view={view} fields={fields} rows={rows} onOpen={setExpanded} hasMore={source.hasMore} onLoadMore={source.loadMore} windowed={windowedCards} /> : null}
          {view.type === 'grid' && !mobile ? (
            <Grid
              doc={doc}
              view={view}
              fields={fields}
              rows={rows}
              actions={actions}
              readOnly={readOnly}
              hasMore={source.hasMore}
              onLoadMore={source.loadMore}
              windowed={windowedCards}
              serverAggregates={serverAggregates}
              selection={selection}
              onSelectionChange={setSelection}
              onExpand={setExpanded}
              onFieldMenu={(field, anchor) => setFieldMenu({ field, anchor })}
              onEditField={(field) => showField({ kind: 'field', id: field.id })}
              onAddField={() => showField({ kind: 'new' })}
              onCreateOption={(fieldId, name) => {
                const next = addOption(doc, fieldId, name);
                update(() => next.doc, 'Add option');
                return next.id;
              }}
              onCreateOptions={(missing) => {
                update((d) => [...missing.entries()].reduce((acc, [fieldId, names]) => addOptions(acc, fieldId, names), d), 'Add options');
                return useBaseDocStore.getState().docs[itemId]?.fields ?? {};
              }}
              onResizeColumn={(fieldId, width) => update((d) => setViewField(d, viewId, fieldId, { width }), 'Resize column')}
              onMoveField={moveColumn}
              collapsedGroups={collapsedGroups}
              onToggleGroup={(groupId) => {
                const next = new Set(collapsedGroups);
                if (next.has(groupId)) next.delete(groupId);
                else next.add(groupId);
                if (view.locked) setLocalCollapsed(next);
                else quiet((d) => setViewConfig(d, viewId, { collapsedGroups: [...next] }));
              }}
              onSearchAll={setSearch}
              onAggregate={(fieldId, aggregate) => update((d) => setViewField(d, viewId, fieldId, { aggregate }), 'Change the footer calculation')}
              tree={tree ? { info: tree.info, onToggle: (id) => setCollapsedRows((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; }), onAddChild: (id) => void actions.addRow(undefined, id).then((row) => { if (row) setCollapsedRows((c) => { const n = new Set(c); n.delete(id); return n; }); }), onOutdent: (id) => { const row = byId.get(id); if (row) actions.setParent(row, ''); } } : undefined}
            />
          ) : null}
        </div>
      ) : null}
      <StatusBar
        loaded={source.hasMore ? `${rows.length.toLocaleString()} loaded` : undefined}
        offline={source.offline}
        selection={selection ? rangesOf(selection).map((r) => ({ rows: rows.slice(r.top, r.bottom + 1), fields: fields.slice(r.left, r.right + 1) })) : null}
      />

      {fieldMenu && menuField ? (
        <FieldMenu
          key={fieldMenu.field.id}
          anchor={fieldMenu.anchor}
          onClose={() => setFieldMenu(null)}
          onRename={(name) => update((d) => renameField(d, menuField.id, name), 'Rename field')}
          context={{
            field: menuField,
            primary: menuField.id === doc.primaryField,
            readOnly,
            pinned: isPinned(doc, view, menuField.id),
            wrap: view.fields.some((v) => v.id === menuField.id && v.wrap === true),
            onEdit: () => showField({ kind: 'field', id: menuField.id }),
            onSort: (dir) => update((d) => setViewSorts(d, viewId, [{ field: menuField.id, dir }]), 'Sort'),
            onFilter: () => {
              update((d) => setViewFilter(d, viewId, withCondition(d.views[viewId]?.filter, menuField, selField?.id === menuField.id && selRow ? cellOf(selRow, menuField) : undefined)), 'Filter');
              setFilterRequest((n) => n + 1);
            },
            onHide: () => update((d) => setViewField(d, viewId, menuField.id, { hidden: true }), 'Hide field'),
            onPin: (pinned) => update((d) => setViewField(d, viewId, menuField.id, { pinned: pinned || undefined }), pinned ? 'Freeze column' : 'Unfreeze column'),
            onWrap: (wrap) => update((d) => setViewField(d, viewId, menuField.id, { wrap: wrap || undefined }), 'Wrap text'),
            onInsert: (side) => showField({ kind: 'new', place: { next: menuField.id, side } }),
            onDuplicate: () => {
              let copy = '';
              update((d) => {
                const made = duplicateField(d, menuField.id);
                copy = made.id;
                return made.doc;
              }, 'Duplicate field');
              if (copy) showField({ kind: 'field', id: copy });
            },
            onDelete: () => update((d) => deleteField(d, menuField.id), 'Delete field'),
          }}
        />
      ) : null}
    </section>
  );
}

/** The view's filter with one more condition on a field: "is" the selected cell's value when there is one, else the field's first operator for the person to fill in. */
function withCondition(filter: FilterNode | undefined, field: FieldDef, value: unknown): FilterNode {
  const ops = operatorsFor(field);
  const valued = value !== undefined && value !== null && value !== '' && !Array.isArray(value) && typeof value !== 'object';
  const op = (valued ? ops.find((o) => o.op === 'is' || o.op === 'eq') : undefined) ?? ops[0];
  const condition: FilterNode = { field: field.id, op: op?.op ?? 'isNotEmpty', ...(valued && op && op.value !== 'none' ? { value } : {}) };
  if (!filter) return { all: [condition] };
  if ('all' in filter) return { all: [...filter.all, condition] };
  return { all: [filter, condition] };
}
