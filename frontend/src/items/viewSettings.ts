/**
 * @file viewSettings.ts
 * @description How a folder presents its children: the view mode, sort, columns, filters and grouping, with the defaults of each kind of container and a defensive reader for whatever the server holds.
 * Ported from planneer@a73f6b2:frontend/src/types/savedView.ts and types/view.ts
 *
 * Drive has no saved views: a stored `savedViews` is ignored, never read or written.
 * Used by: ChildrenView, the container toolbar, the view preferences store.
 */
import { ITEM_TYPES } from '@/generated/itemTypes';
import type { GlyphKind } from './glyphKinds';
import type { ChildrenMode, IndexPlacement, ItemType, SortField, SortSpec, ViewSettings } from './types';

export const CHILDREN_MODES: readonly ChildrenMode[] = ['table', 'grid', 'visual', 'list'];

/** A stored mode, with the removed ones mapped to the nearest kept one (cards are a grid with text, a board is a table grouped by tag). */
function readMode(value: unknown): ChildrenMode | undefined {
  if (value === 'cards') return 'grid';
  if (value === 'board') return 'table';
  return CHILDREN_MODES.find((m) => m === value);
}

/** The optional table columns, besides the name. */
export const COLUMN_IDS = ['people', 'tags', 'modified', 'size', 'type', 'created'] as const;
export type ColumnId = (typeof COLUMN_IDS)[number];

export const DEFAULT_COLUMNS: readonly ColumnId[] = ['people', 'tags', 'modified', 'size'];

export const MODIFIED_RANGES = ['any', 'today', 'week', 'month', 'year'] as const;
export type ModifiedRange = (typeof MODIFIED_RANGES)[number];

/** The filters of a container's listing. An absent or empty field filters nothing. */
export interface ItemFilters {
  /** The tab pill: one item type. */
  tab?: ItemType | 'all';
  /** The type chip: glyph kinds (pdf, image, folder, ...). */
  kinds?: GlyphKind[];
  modified?: ModifiedRange;
  /** User ids (the person who last changed the item). */
  people?: string[];
  tags?: string[];
}

/** The presentation with every default filled in. */
export interface ResolvedView {
  mode: ChildrenMode;
  indexPlacement: IndexPlacement;
  sort: SortSpec;
  columns: ColumnId[];
  filters: ItemFilters;
  groupBy: string;
  /** The folder's description, shown in its header ('' when none). */
  description: string;
  /** A page folder's subpages are not listed in the Pages tree. */
  hideSubpagesInTree: boolean;
}

/** The kinds of container a default depends on. */
interface ContainerKind {
  /** A folder with an index page. */
  pageFolder: boolean;
}

/** The longest folder description kept (a sentence or two; the header is not a document). */
export const MAX_DESCRIPTION = 280;

const SORT_FIELDS: readonly SortField[] = ['name', 'updated', 'created', 'kind', 'size', 'order'];
const TYPE_IDS: readonly string[] = ITEM_TYPES;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function readSort(value: unknown): SortSpec | undefined {
  if (!isRecord(value)) return undefined;
  const by = SORT_FIELDS.find((f) => f === value.by);
  if (!by) return undefined;
  return { by, dir: value.dir === 'desc' ? 'desc' : 'asc', ...(value.foldersFirst === false ? { foldersFirst: false } : {}) };
}

function readColumns(value: unknown): ColumnId[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return COLUMN_IDS.filter((id) => value.includes(id));
}

function readFilters(value: unknown): ItemFilters {
  if (!isRecord(value)) return {};
  const filters: ItemFilters = {};
  if (typeof value.tab === 'string' && (value.tab === 'all' || TYPE_IDS.includes(value.tab))) filters.tab = value.tab as ItemFilters['tab'];
  const kinds = strings(value.kinds);
  if (kinds.length > 0) filters.kinds = kinds as GlyphKind[];
  const modified = MODIFIED_RANGES.find((r) => r === value.modified);
  if (modified && modified !== 'any') filters.modified = modified;
  const people = strings(value.people);
  if (people.length > 0) filters.people = people;
  const tags = strings(value.tags);
  if (tags.length > 0) filters.tags = tags;
  return filters;
}

/** Reads stored settings of unknown shape (older or hand-edited data is ignored field by field). */
export function readViewSettings(value: unknown): ViewSettings {
  if (!isRecord(value)) return {};
  const settings: ViewSettings = {};
  const mode = readMode(value.mode);
  if (mode) settings.mode = mode;
  if (value.indexPlacement === 'above' || value.indexPlacement === 'below') settings.indexPlacement = value.indexPlacement;
  const sort = readSort(value.sort);
  if (sort) settings.sort = sort;
  if (typeof value.groupBy === 'string') settings.groupBy = value.groupBy;
  if (value.filters !== undefined) settings.filters = readFilters(value.filters);
  const columns = readColumns(value.columns);
  if (columns) settings.columns = columns;
  if (typeof value.description === 'string') settings.description = value.description.slice(0, MAX_DESCRIPTION);
  if (value.hideSubpagesInTree === true) settings.hideSubpagesInTree = true;
  return settings;
}

/** The settings with the defaults of this kind of container filled in. */
export function resolveViewSettings(container: ContainerKind, stored: unknown): ResolvedView {
  const settings = readViewSettings(stored);
  return {
    // A page folder lists its subpages (the list); a drive folder has no list mode, it is the table.
    mode: container.pageFolder ? 'list' : settings.mode && settings.mode !== 'list' ? settings.mode : 'table',
    indexPlacement: settings.indexPlacement ?? 'above',
    // A page's subpages follow the manual order of the Pages tree (equal positions fall back to the name); a drive folder lists by name.
    sort: settings.sort ?? (container.pageFolder ? { by: 'order', dir: 'asc' } : { by: 'name', dir: 'asc' }),
    columns: settings.columns ?? [...DEFAULT_COLUMNS],
    filters: settings.filters ?? {},
    // The subpage list groups only on request.
    groupBy: settings.groupBy ?? 'none',
    description: settings.description ?? '',
    hideSubpagesInTree: settings.hideSubpagesInTree === true,
  };
}

/** How many filters are applied, for the dot on the filter tool. */
export function activeFilterCount(filters: ItemFilters): number {
  return (
    Number(Boolean(filters.tab && filters.tab !== 'all')) +
    Number((filters.kinds?.length ?? 0) > 0) +
    Number(Boolean(filters.modified && filters.modified !== 'any')) +
    Number((filters.people?.length ?? 0) > 0) +
    Number((filters.tags?.length ?? 0) > 0)
  );
}
