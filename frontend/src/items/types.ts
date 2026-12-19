/**
 * @file types.ts
 * @description The item model as the client sees it: the item record, the view settings of folders and task lists, the rows of a folder listing and breadcrumbs.
 * Based on planneer@a73f6b2:frontend/src/types/page.ts and types/tree.ts
 *
 * An item is what the server returns in listings and responses: never `doc`, `docText` or `previewStructured`. The
 * fields match the `items` collection (docs/api/items.md). The old `viewMode`, `isTopLevel`, `childCount` and
 * `collection*` fields are gone: a type's behavior comes from the registry and a folder's or task list's presentation from `viewSettings`.
 * Used by: the api layer, the sync engine, stores, selectors and every view.
 */
import type { ItemType } from '@/generated/itemTypes';
import type { ColumnId, ItemFilters } from './viewSettings';

export type { ItemType };

/** How a folder or task list shows its children. */
/** The modes of a listing: `table` is the Drive's "List"; `list` is the subpage list of a page folder (no control). The old `cards` and `board` read as `grid` and `table`. */
export type ChildrenMode = 'table' | 'grid' | 'visual' | 'list';

/** Where a page folder shows its index page relative to the rest of its children. */
export type IndexPlacement = 'above' | 'below';

export type SortField = 'name' | 'updated' | 'created' | 'kind' | 'size' | 'order';

export interface SortSpec {
  by: SortField;
  dir: 'asc' | 'desc';
  /** `false` lists folders among the files in the sort order instead of first (the Sort menu's "Folders first" switch). Absent means first. */
  foldersFirst?: boolean;
}

/**
 * The presentation of a folder or `.dtasks` item, as stored in the item's `viewSettings`. The shape of the filters
 * and columns is in `viewSettings.ts`, which also reads whatever the server holds defensively.
 */
export interface ViewSettings {
  mode?: ChildrenMode;
  indexPlacement?: IndexPlacement;
  sort?: SortSpec;
  /** How a page folder's subpage list is grouped: `none`, `tag`, `edited` or `editor`. */
  groupBy?: string;
  filters?: ItemFilters;
  columns?: ColumnId[];
  /** A folder's description, shown under its title. */
  description?: string;
  /** On a page folder: its subpages are left out of the Pages tree (the row shows a mark and the count instead). */
  hideSubpagesInTree?: boolean;
}

/** An item as the server returns it in listings and responses. */
export interface Item {
  id: string;
  workspace: string;
  created: string;
  updated: string;
  createdBy: string;
  updatedBy: string;
  /** The user who last changed the item's content or name; the server writes it. '' when nobody is recorded. */
  lastEditedBy: string;
  type: ItemType;
  /** A folder id, or '' for the workspace root. Never null. */
  parent: string;
  /** With the extension of its type: `Budget.dpage`. */
  name: string;
  /** Ids of the ancestor folders: `/a/b/`. Server only. */
  path: string;
  order: number;
  icon: string;
  color: string;
  cover: unknown;
  tags: string[] | null;
  excerpt: string;
  /** On a page folder: the id of its index page. Otherwise ''. */
  index: string;
  size: number;
  mime: string;
  currentVersion: string;
  meta: unknown;
  takenAt: string;
  /** The local capture time (`takenAt` plus the offset where it was taken); sent by the photo endpoints, absent elsewhere (then `takenAt`). */
  takenLocal?: string;
  /** `live:<id>` or `burst:<id>` on a member of a live photo or burst (photo endpoints only). */
  mediaGroup?: string;
  /** How many live members the group has; a burst tile says "Burst · 12" with it. */
  groupCount?: number;
  /** The server folds this member away on the timeline (the video of a live photo, a frame behind a burst's cover). */
  timelineHidden?: boolean;
  thumbHash: string;
  thumbs: Record<string, string> | null;
  url: string;
  /** On folders: native items in the subtree. */
  nativeCount: number;
  /** On folders: direct children that are files, or folders without native items. */
  lazyCount: number;
  /** On folders: live, visible direct children of any kind (what a name hint like "12 items" says). */
  childCount: number;
  /** ISO time of the soft delete, or ''. */
  deleted: string;
  hidden: boolean;
  /** `pages`, `tasks`, `whiteboards`, `journal`, `inbox`, or ''. */
  system: string;
  dailyNoteDate: string;
  viewSettings: ViewSettings | null;
}

/** One row of a folder listing: the item, and whether this device holds it in its sync set. */
export interface FolderListingRow {
  item: Item;
  synced: boolean;
}

/** An ancestor in the path to an item, for navigation. */
export interface Breadcrumb {
  id: string;
  name: string;
  type: ItemType;
  icon: string;
  color: string;
}
