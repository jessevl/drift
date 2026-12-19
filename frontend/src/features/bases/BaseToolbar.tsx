/**
 * @file BaseToolbar.tsx
 * @description The toolbar of a base, labelled so it reads at a glance: a search field ("Search 10 records"), the Filter, Sort and Group pills (a pill with something set turns coral-soft and shows it: "Category is not Rent"; their editors are quick popovers), Customize (Fields, Layout and Colors open the view's settings in the side panel; the row height is set in the menu), a "…" menu with everything else (undo, add field (the side panel's new-field form), formula bar, expand, import, export, print), and "+ Record" as the one primary button. The formula bar sits under it only while a formula cell is selected or when it is switched on. The model of what shows is `toolbarModel`.
 * Used by: the base view.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpDown, Filter, Layers, MoreHorizontal, Plus, Search, SlidersHorizontal } from '@/items/icons/lucide';
import { useElementWidth } from '@/items/children/useElementWidth';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import type { BaseDoc, FieldDef, RowHeight, ViewDef } from '@/items/bases/types';
import { setRowHeight, setViewFilter, setViewGroups, setViewSorts } from './docOps';
import { FormulaBar } from './FormulaBar';
import { showField } from './panel/showField';
import { showSettings } from './panel/showSettings';
import { FilterPanel } from './panels/FilterPanel';
import { GroupPanel, SortPanel } from './panels/SortGroupPanel';
import { ExportMenu, ImportDialog } from './transfer/TransferMenu';
import { customizeEntries, fitPills, formulaBarShown, overflowItems, toolbarPills, type CustomizeId, type OverflowId, type PillId } from './toolbarModel';

/** The quick popovers of the toolbar's pills. */
type PanelKind = 'filter' | 'sort' | 'group';

interface Props {
  baseId: string;
  name: string;
  doc: BaseDoc;
  view: ViewDef;
  readOnly: boolean;
  /** The view is locked: its filter, sorts, groups and layout cannot be changed until it is unlocked. */
  locked?: boolean;
  /** How many records the base has, for the search field's text. */
  recordCount: number;
  search: string;
  onSearch: (text: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onAddRow: () => void;
  onDeleteRows: () => void;
  hasRowSelection: boolean;
  onExpand: () => void;
  onUpdateDoc: (change: (doc: BaseDoc) => BaseDoc) => void;
  workspace: string;
  /** The field and row label of the selected cell, for the formula bar. */
  selectedField: FieldDef | undefined;
  reference: ReactNode;
  content: ReactNode;
  /** Counts the requests to open the filter (the field menu's "Filter"); each new count opens it. */
  filterRequest: number;
}

const HEIGHTS: { id: RowHeight; label: string }[] = [
  { id: 'short', label: 'Short rows' },
  { id: 'medium', label: 'Medium rows' },
  { id: 'tall', label: 'Tall rows' },
];

const CUSTOMIZE_LABELS: Record<Exclude<CustomizeId, 'height'>, string> = { fields: 'Fields', layout: 'Layout', colors: 'Colors' };
const PILL_ICONS = { filter: Filter, sort: ArrowUpDown, group: Layers, customize: SlidersHorizontal } as const;
/** Why a locked view's controls are off. */
const LOCKED_REASON = 'This view is locked. Unlock it from its tab menu to change it.';
const FOCUS = 'focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

function recordsText(count: number): string {
  return `Search ${count.toLocaleString()} ${count === 1 ? 'record' : 'records'}`;
}

export function BaseToolbar(p: Props) {
  const { doc, view } = p;
  const [open, setOpen] = useState<{ kind: PanelKind; anchor: PanelAnchor } | null>(null);
  const [menu, setMenu] = useState<{ kind: 'customize' | 'more'; anchor: PanelAnchor } | null>(null);
  const [exporting, setExporting] = useState<PanelAnchor | null>(null);
  const [importing, setImporting] = useState(false);
  const [formulaBarOn, setFormulaBarOn] = useState(false);

  const row = useRef<HTMLDivElement>(null);
  const width = useElementWidth(row, 1000);
  const { shown: pills, hidden } = fitPills(toolbarPills(doc, view), width);
  const showBar = view.type === 'grid' && formulaBarShown(formulaBarOn, p.selectedField);
  useEffect(() => {
    if (p.filterRequest === 0) return;
    const pill = row.current?.querySelector<HTMLElement>('[data-testid="filter"]');
    setOpen({ kind: 'filter', anchor: pill ? anchorOf(pill) : { x: 24, y: 110 } });
  }, [p.filterRequest]);

  const onPill = (id: PillId, button: HTMLElement) => {
    const anchor = anchorOf(button);
    if (id === 'customize') setMenu({ kind: 'customize', anchor });
    else setOpen({ kind: id, anchor });
  };

  const customize: MenuEntry[] = customizeEntries(view).flatMap((id): MenuEntry[] => {
    if (id !== 'height') return [{ id, label: CUSTOMIZE_LABELS[id], onSelect: () => showSettings({ kind: 'view', viewId: view.id, section: id }) }];
    return HEIGHTS.map((h, i) => ({ id: h.id, label: h.label, heading: i === 0 ? 'Row height' : undefined, divider: i === 0, checked: (view.rowHeight ?? 'short') === h.id, onSelect: () => p.onUpdateDoc((d) => setRowHeight(d, view.id, h.id)) }));
  });

  const run: Record<OverflowId, () => void> = {
    undo: p.onUndo,
    redo: p.onRedo,
    'add-field': () => showField({ kind: 'new' }),
    'delete-rows': p.onDeleteRows,
    'formula-bar': () => setFormulaBarOn((on) => !on),
    expand: p.onExpand,
    import: () => setImporting(true),
    export: () => setExporting(menu?.anchor ?? { x: 24, y: 110 }),
    print: () => window.print(),
  };
  // Pills that do not fit the row wait here, so "+ Record" stays on it.
  const hiddenEntries: MenuEntry[] = hidden.map((pill) => {
    const Icon = PILL_ICONS[pill.id];
    const icon = <Icon className="h-4 w-4" strokeWidth={1.7} />;
    if (pill.id === 'customize') return { id: 'customize', label: 'Customize', icon, submenu: customize, disabled: p.locked === true, onSelect: () => undefined };
    const kind: PanelKind = pill.id;
    return { id: pill.id, label: pill.label, icon, disabled: p.locked === true, onSelect: () => setOpen({ kind, anchor: menu?.anchor ?? { x: 24, y: 110 } }) };
  });
  const overflow: MenuEntry[] = [...hiddenEntries, ...overflowItems({ view, readOnly: p.readOnly, canUndo: p.canUndo, canRedo: p.canRedo, hasRowSelection: p.hasRowSelection, formulaBarOn }).map((item, index) => ({
    id: item.id,
    label: item.label,
    disabled: item.disabled,
    checked: item.checked,
    danger: item.danger,
    divider: item.divider || (index === 0 && hiddenEntries.length > 0),
    onSelect: run[item.id],
  }))];

  return (
    <>
      <div ref={row} role="toolbar" aria-label="Base tools" data-testid="base-toolbar" className="flex flex-wrap items-center gap-2" data-print-hide="">
        <label className="flex h-[34px] w-full min-w-0 items-center gap-2 rounded-[10px] border border-[var(--line)] bg-[var(--paper-2)] px-3 text-[var(--ink-2)] focus-within:border-[var(--focus-ring)] sm:w-auto sm:max-w-[220px] sm:min-w-[172px] sm:flex-1">
          <Search className="h-4 w-4 flex-shrink-0" strokeWidth={1.7} aria-hidden="true" />
          <input type="search" value={p.search} onChange={(e) => p.onSearch(e.target.value)} placeholder={recordsText(p.recordCount)} aria-label="Search rows" data-testid="base-search" className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-2)]" />
        </label>
        {pills.map((pill) => {
          const Icon = PILL_ICONS[pill.id];
          return (
            <button
              key={pill.id}
              type="button"
              data-testid={pill.id}
              aria-haspopup={pill.id === 'customize' ? 'menu' : 'dialog'}
              data-active={pill.active}
              disabled={p.locked === true}
              title={p.locked ? LOCKED_REASON : undefined}
              onClick={(e) => onPill(pill.id, e.currentTarget)}
              className={`flex h-[34px] max-w-[18rem] items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold ${FOCUS} ${
                pill.active ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--hover)]'
              } ${p.locked ? 'opacity-50' : ''}`}
            >
              <Icon className="h-4 w-4 flex-shrink-0" strokeWidth={1.7} aria-hidden="true" />
              <span className="truncate">{pill.label}</span>
            </button>
          );
        })}
        <div className="flex-1" />
        <button type="button" aria-label="More" aria-haspopup="menu" data-testid="toolbar-more" onClick={(e) => setMenu({ kind: 'more', anchor: anchorOf(e.currentTarget) })} className={`flex h-[34px] w-[34px] items-center justify-center rounded-[var(--radius-tree)] text-[var(--ink-2)] hover:bg-[var(--hover)] ${FOCUS}`}>
          <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
        </button>
        {!p.readOnly ? (
          <button type="button" aria-label="Add record" data-testid="add-record" onClick={p.onAddRow} className={`flex h-[34px] items-center gap-1.5 rounded-full bg-[var(--coral-strong)] px-3.5 text-[13px] font-semibold text-[var(--color-button-primary-text)] hover:brightness-105 ${FOCUS}`}>
            <Plus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            Record
          </button>
        ) : null}
      </div>
      {showBar ? (
        <div className="overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)]">
          <FormulaBar reference={p.reference}>{p.content}</FormulaBar>
        </div>
      ) : null}

      {menu ? (
        <FloatingPanel anchor={menu.anchor} onClose={() => setMenu(null)} label={menu.kind === 'more' ? 'More tools' : 'Customize'} role="menu">
          <MenuList entries={menu.kind === 'more' ? overflow : customize} onDone={() => setMenu(null)} />
        </FloatingPanel>
      ) : null}
      {open ? (
        <FloatingPanel anchor={open.anchor} onClose={() => setOpen(null)} label={`${open.kind} panel`} className="max-h-[70vh] !max-w-none overflow-y-auto">
          {open.kind === 'filter' ? <FilterPanel doc={doc} filter={view.filter} onChange={(next) => p.onUpdateDoc((d) => setViewFilter(d, view.id, next))} /> : null}
          {open.kind === 'sort' ? <SortPanel doc={doc} items={view.sorts} onChange={(next) => p.onUpdateDoc((d) => setViewSorts(d, view.id, next))} /> : null}
          {open.kind === 'group' ? <GroupPanel doc={doc} items={view.groups} onChange={(next) => p.onUpdateDoc((d) => setViewGroups(d, view.id, next))} /> : null}
        </FloatingPanel>
      ) : null}
      {exporting ? <ExportMenu baseId={p.baseId} workspace={p.workspace} name={p.name} doc={doc} view={view} anchor={exporting} onClose={() => setExporting(null)} /> : null}
      {importing ? <ImportDialog baseId={p.baseId} onClose={() => setImporting(false)} /> : null}
    </>
  );
}
