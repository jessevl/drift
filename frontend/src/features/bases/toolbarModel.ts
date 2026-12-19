/**
 * @file toolbarModel.ts
 * @description What the base toolbar shows, as pure functions: the labelled pills (Filter, Sort, Group, Customize) with the text an active one wears ("Category is not Rent", "Date, newest", "Group: Month"), what Customize offers in each kind of view (its entries open the view's settings in the side panel), the entries of the overflow menu, and when the formula bar shows. The component only draws this.
 * Used by: the base toolbar.
 */
import { operatorsFor } from '@/items/bases/filterOps';
import { filterCount } from '@/items/bases/evaluate';
import type { BaseDoc, FieldDef, FilterNode, GroupSpec, SortSpec, ViewDef, ViewType } from '@/items/bases/types';

export type PillId = 'filter' | 'sort' | 'group' | 'customize';

export interface Pill {
  id: PillId;
  /** The text on the pill: its name, or a summary of what is set. */
  label: string;
  /** Something is set: the pill is drawn as a coral-soft chip. */
  active: boolean;
}

/** What Customize offers: the sections of the view's settings it opens in the side panel, and the row height it sets in place. */
export type CustomizeId = 'fields' | 'layout' | 'colors' | 'height';

const DATE_TYPES = new Set(['date', 'createdTime', 'lastEditedTime']);
const NUMBER_TYPES = new Set(['number', 'rating', 'progress', 'autoNumber']);

/** The one condition of a filter that holds exactly one, else null. */
function onlyCondition(node: FilterNode): { field: string; op: string; value?: unknown } | null {
  if ('all' in node || 'any' in node) {
    const kids = 'all' in node ? node.all : node.any;
    const live = kids.filter((k) => filterCount(k) > 0);
    return live.length === 1 && live[0] ? onlyCondition(live[0]) : null;
  }
  return node.field ? node : null;
}

/** A condition's value as words: option ids become names, lists are joined. */
function valueText(field: FieldDef, value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (Array.isArray(value)) return value.map((v) => valueText(field, v)).filter(Boolean).join(', ');
  if (typeof value === 'string') return field.config.options?.find((o) => o.id === value)?.name ?? value;
  return String(value);
}

/** "Category is not Rent" for one condition, "3 filters" for more, "Filter" for none. */
export function filterLabel(doc: BaseDoc, filter: FilterNode): string {
  const count = filterCount(filter);
  if (count === 0) return 'Filter';
  const only = onlyCondition(filter);
  if (!only) return `${count} filters`;
  const field = doc.fields[only.field];
  if (!field) return 'Filter';
  const op = operatorsFor(field, doc).find((o) => o.op === only.op)?.label ?? only.op;
  return [field.name, op, valueText(field, only.value)].filter(Boolean).join(' ');
}

function directionWord(field: FieldDef, dir: SortSpec['dir']): string {
  if (DATE_TYPES.has(field.type)) return dir === 'desc' ? 'newest' : 'oldest';
  if (NUMBER_TYPES.has(field.type)) return dir === 'desc' ? 'high to low' : 'low to high';
  return dir === 'desc' ? 'Z to A' : 'A to Z';
}

/** "Date, newest" for one sort, "Date, newest +1" for more, "Sort" for none. */
export function sortLabel(doc: BaseDoc, sorts: SortSpec[]): string {
  const [first] = sorts;
  const field = first ? doc.fields[first.field] : undefined;
  if (!first || !field) return 'Sort';
  const more = sorts.length > 1 ? ` +${sorts.length - 1}` : '';
  return `${field.name}, ${directionWord(field, first.dir)}${more}`;
}

/** "Group: Month" for one grouping, "Group: Month +1" for more, "Group" for none. */
export function groupLabel(doc: BaseDoc, groups: GroupSpec[]): string {
  const [first] = groups;
  const field = first ? doc.fields[first.field] : undefined;
  if (!first || !field) return 'Group';
  return `Group: ${field.name}${groups.length > 1 ? ` +${groups.length - 1}` : ''}`;
}

/** The views whose rows are grouped by `view.groups` and so show the Group pill: a grid (group rows), a timeline (lanes) and a kanban (swimlanes). One list, so a view type that learns grouping is added here. */
export const GROUPED_VIEWS: ReadonlySet<ViewType> = new Set<ViewType>(['grid', 'timeline', 'kanban']);

/** The pills of a view, in order. A form has no records to narrow; a pivot only filters (its settings order and lay out its keys); the views in GROUPED_VIEWS group. */
export function toolbarPills(doc: BaseDoc, view: ViewDef): Pill[] {
  if (view.type === 'form') return [];
  const filter: Pill = { id: 'filter', label: filterLabel(doc, view.filter), active: filterCount(view.filter) > 0 };
  if (view.type === 'pivot') return [filter];
  const pills: Pill[] = [filter, { id: 'sort', label: sortLabel(doc, view.sorts), active: view.sorts.length > 0 }];
  if (GROUPED_VIEWS.has(view.type)) pills.push({ id: 'group', label: groupLabel(doc, view.groups), active: view.groups.length > 0 });
  if (customizeEntries(view).length > 0) pills.push({ id: 'customize', label: 'Customize', active: false });
  return pills;
}

/** Below this toolbar width the pills simply wrap (a phone); above it (a stage beside the wide side panel included) they share the row with the search, "…" and "+ Record" and the ones that do not fit move into "…". */
const WRAP_BELOW = 520;
/** The room around the pills: the search field, "…" and "+ Record" with their gaps. */
const PILL_ROOM = 300;
const PILL_WIDTH = 120;

/**
 * Which pills stay on the toolbar row at this width: the ones with something set always, then the others in order, with
 * Customize the first to go. The rest are `hidden` and the "…" menu offers them, so "+ Record" never wraps onto its own line.
 */
export function fitPills(pills: readonly Pill[], width: number): { shown: Pill[]; hidden: Pill[] } {
  if (width < WRAP_BELOW) return { shown: [...pills], hidden: [] };
  const room = Math.max(2, Math.floor((width - PILL_ROOM) / PILL_WIDTH));
  const keep = new Set<PillId>(pills.filter((pill) => pill.active).map((pill) => pill.id));
  for (const pill of pills) if (keep.size < room && pill.id !== 'customize') keep.add(pill.id);
  if (keep.size < room) keep.add('customize');
  return { shown: pills.filter((pill) => keep.has(pill.id)), hidden: pills.filter((pill) => !keep.has(pill.id)) };
}

/** The views whose cards or bars have a layout (Customize › Layout). */
const LAID_OUT_VIEWS: ReadonlySet<ViewType> = new Set<ViewType>(['kanban', 'gallery', 'calendar', 'timeline']);

/** What Customize lists: the fields, the layout of the views that have one, the colors, and the row height of a grid. A form, a chart, a pivot and a dashboard have none of these (a chart's and a pivot's own Settings hold theirs). */
export function customizeEntries(view: ViewDef): CustomizeId[] {
  if (view.type === 'grid') return ['fields', 'colors', 'height'];
  if (LAID_OUT_VIEWS.has(view.type)) return ['fields', 'layout', 'colors'];
  return [];
}

export type OverflowId = 'undo' | 'redo' | 'add-field' | 'delete-rows' | 'formula-bar' | 'expand' | 'import' | 'export' | 'print';

export interface OverflowItem {
  id: OverflowId;
  label: string;
  disabled?: boolean;
  checked?: boolean;
  danger?: boolean;
  divider?: boolean;
}

interface OverflowState {
  view: ViewDef;
  readOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasRowSelection: boolean;
  formulaBarOn: boolean;
}

/** The overflow menu: history, adding and removing, the formula bar of a grid, expanding a record, and moving data in and out. A viewer sees no editing entries. */
export function overflowItems({ view, readOnly, canUndo, canRedo, hasRowSelection, formulaBarOn }: OverflowState): OverflowItem[] {
  const grid = view.type === 'grid';
  const items: OverflowItem[] = [];
  if (!readOnly) {
    items.push({ id: 'undo', label: 'Undo', disabled: !canUndo }, { id: 'redo', label: 'Redo', disabled: !canRedo });
    items.push({ id: 'add-field', label: 'Add field', divider: true });
    items.push({ id: 'delete-rows', label: 'Delete selected rows', disabled: !hasRowSelection, danger: true });
  }
  if (grid) items.push({ id: 'formula-bar', label: 'Formula bar', checked: formulaBarOn, divider: items.length > 0 });
  items.push({ id: 'expand', label: 'Expand record', divider: items.length > 0 && !grid });
  if (!readOnly) items.push({ id: 'import', label: 'Import…', divider: true });
  items.push({ id: 'export', label: 'Export…', divider: readOnly });
  items.push({ id: 'print', label: 'Print' });
  return items;
}

/** The formula bar shows when it was switched on, or while the selected cell belongs to a formula field (the base view leaves out a whole selected column). */
export function formulaBarShown(switchedOn: boolean, selected: FieldDef | undefined): boolean {
  return switchedOn || selected?.type === 'formula';
}
