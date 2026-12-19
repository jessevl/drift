/**
 * @file registry.ts
 * @description Item type registry for the UI: the generated type specs plus each type's slots (views, actions).
 * Used by: every feature that needs to know what a type is. Never branch on `item.type === 'page'` elsewhere;
 * add a capability here instead.
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { lazyView } from './lazyView';
import { PageSkeleton } from '@/items/ui/PageSkeleton';
import type { LucideIcon } from '@/items/icons/lucide';
import { glassIconOf } from '@/items/icons/glassComponents';
import type { LineName } from '@frameer/icons/line';
import { ITEM_TYPES, ITEM_TYPE_SPECS, type ItemType, type ItemTypeSpec } from '@/generated/itemTypes';
import { fileFamilyOf } from './glyphKinds';
import { preloadableLazy, type PreloadableComponent } from '@/lib/preloadableLazy';

/** The least an item needs for name-based lookups. */
interface NamedItem {
  type: ItemType;
  name: string;
}

/** What the icon slot looks at: the name and MIME type tell a PDF from a photo. */
type IconSubject = NamedItem & { mime: string };

/** What the action slot looks at: enough to tell a page folder from a plain folder, and an index page from a page. */
type ActionSubject = NamedItem & { id: string; index: string; nativeCount: number; lazyCount: number; mime: string };

/** The context of an item's actions: the folder it is in, when known. */
export interface ActionContext {
  parent?: { index: string } | undefined;
}

/**
 * An action a type adds to the shared list (Open, Rename, Move to, ... are the same for every type). The id names the
 * implementation in `items/actions`.
 */
export interface ItemAction {
  id: string;
  label: string;
  /** The Drift line drawing in front of the entry (its own, never shared with another action of the menu). */
  line: LineName;
}

/** The four icons at the top of an item's context menu: what people most often do with that kind of item. */
export type QuickActionId = 'preview' | 'open' | 'new' | 'share' | 'star' | 'album' | 'download';

type LazyComponent = LazyExoticComponent<ComponentType<{ itemId: string }>>;

/** What the embed block hands its type so the embed can keep settings (a base's view, height and overrides) in the block. */
export interface EmbedControls {
  /** The block's element props. */
  props: Record<string, unknown>;
  /** Merges props into the block. */
  update: (patch: Record<string, unknown>) => void;
  readOnly: boolean;
}

type EmbedComponent = LazyExoticComponent<ComponentType<{ itemId: string; embed?: EmbedControls }>>;

/**
 * A type's complete definition. The generated spec is fixed by shared/item-types.json; the optional slots are
 * registered by the steps that build them (views 14-16, previews 22).
 */
export interface ItemTypeDef extends ItemTypeSpec {
  /** Full view at /i/$id. Lazy, and warmable: `lazyView` (pages, lists, bases, boards) or `preloadableLazy` (the album); once warmed either renders in the commit that opens it. */
  View?: (LazyComponent | PreloadableComponent<{ itemId: string }>) & { preload?: () => Promise<void> };
  /** What the full view shows while it, or the workspace, is still loading: the view's own layout in quiet lines, so nothing moves when it arrives. `name` is the item's name when it is known. */
  Skeleton?: ComponentType<{ name?: string }>;
  /** Fetches the View's code ahead, so the open renders it in the same commit (no "Opening…" held for 300 ms). */
  preloadView?: () => Promise<void>;
  /** Side panel Preview tab. */
  Preview?: LazyComponent;
  /** ItemEmbed inside a page. */
  Embed?: EmbedComponent;
  /** The picture of a "Jump back in" tile on Home, for types whose preview is more than a glyph or an excerpt. */
  Tile?: LazyComponent;
  /** The glyph's icon. */
  icon: (item: IconSubject) => LucideIcon;
  /** Path of a thumbnail image for tiles and cards, or null. The caller adds the access token. */
  thumbnail: (item: { thumbs: Record<string, string> | null }, preferred?: ThumbSize) => string | null;
  /** The quick icon row of the context menu (four ids, in order). A selection of several items shows only the ones that apply to all. */
  quickActions: (item: ActionSubject) => QuickActionId[];
  /** Actions this type adds to the shared list. */
  actions: (item: ActionSubject, context: ActionContext) => ItemAction[];
  /**
   * The rows between Tag and More that depend on what the type is: Copy link for every item, and Versions for those that
   * keep a history (uploaded files and the versioned types). One item only; a selection offers neither.
   */
  menuActions: (item: ActionSubject) => ItemAction[];
  /** Whether items of this type can hold a child of the given type (drop targets, Move to, Copy to). */
  canAccept: (childType: ItemType) => boolean;
  /**
   * Whether the item takes a dragged item as a reference (an album lists photos that live elsewhere, so it is no
   * container: `canAccept` stays false). Drop targets ask this after `canAccept`.
   */
  acceptsReference: (target: { excerpt: string }, dragged: { type: ItemType; mime: string }) => boolean;
  createDefaults?: () => Record<string, unknown>;
}

/** The sizes the server makes: 256, 768 and 1600 px on the long side. */
export type ThumbSize = 's' | 'm' | 'l';

/** A thumbnail's path (`/api/blobs/<sha>?v=m`), for the types that can have one: the preferred size (medium by default), else another. */
function blobThumbnail(item: { thumbs: Record<string, string> | null }, preferred: ThumbSize = 'm'): string | null {
  const thumbs = item.thumbs;
  for (const size of [preferred, 'm', 's', 'l']) {
    const sha = thumbs?.[size];
    if (sha) return `/api/blobs/${sha}?v=${size}`;
  }
  return null;
}

const NO_ACTIONS: ItemTypeDef['actions'] = () => [];
/** Open, Share, Star, Download: native items and everything that has no better first four. */
const OPEN_QUICK: ItemTypeDef['quickActions'] = () => ['open', 'share', 'star', 'download'];
const NO_CHILDREN: ItemTypeDef['canAccept'] = () => false;
const NO_THUMBNAIL: ItemTypeDef['thumbnail'] = () => null;
const NO_REFERENCES: ItemTypeDef['acceptsReference'] = () => false;

/** Whether a file is a photo or a video, which is all an album can hold. */
export function isAlbumMedia(item: { type: ItemType; mime: string }): boolean {
  return item.type === 'file' && (item.mime.startsWith('image/') || item.mime.startsWith('video/'));
}

/** Whether a file is a table the bases import reads: a workbook (XLSX, XLS, ODS) or delimited text (CSV, TSV). */
export function isTabularFile(item: { type: ItemType; name: string }): boolean {
  return item.type === 'file' && /\.(xlsx|xls|ods|csv|tsv)$/i.test(item.name);
}

/** The server writes "Smart album · <rules>" as a smart album's excerpt; a smart album fills itself and takes no drops. */
const isSmartExcerpt = (excerpt: string): boolean => excerpt.startsWith('Smart album');

/** The UI slots every type fills. Page folders are folders with an `index`, so the folder entry decides on that. */
const ui: Readonly<Record<ItemType, Pick<ItemTypeDef, 'icon' | 'thumbnail' | 'quickActions' | 'actions' | 'canAccept'> & Partial<Pick<ItemTypeDef, 'acceptsReference'>>>> = {
  folder: {
    icon: () => glassIconOf('folder'),
    thumbnail: NO_THUMBNAIL,
    // A plain folder starts a new folder inside; a page folder is a page and opens.
    quickActions: (item) => [item.index === '' ? 'new' : 'open', 'share', 'star', 'download'],
    // A page folder that holds only its index can turn back into the page.
    actions: (item): ItemAction[] => [
      ...(item.index !== '' ? [{ id: 'add-subpage', label: 'Add subpage', line: 'addpage' as const }] : []),
      ...(item.index !== '' && item.nativeCount === 1 && item.lazyCount === 0 ? [{ id: 'demote', label: 'Turn back into a page', line: 'demote' as const }] : []),
      ...(item.index === '' ? [{ id: 'new-smart', label: 'New smart folder inside', line: 'smartfolder' as const }] : []),
    ],
    canAccept: () => true,
  },
  page: {
    quickActions: OPEN_QUICK,
    icon: () => glassIconOf('page'),
    thumbnail: NO_THUMBNAIL,
    // A page becomes a page folder by getting its first subpage; dropping a page onto it does the same (a page folder is a page).
    actions: () => [{ id: 'add-subpage', label: 'Add subpage', line: 'addpage' }],
    canAccept: (childType) => childType === 'page',
  },
  tasks: {
    quickActions: OPEN_QUICK,
    icon: () => glassIconOf('tasks'),
    thumbnail: NO_THUMBNAIL,
    actions: () => [
      { id: 'manage-sections', label: 'Manage sections…', line: 'group' },
      { id: 'clear-completed', label: 'Clear completed tasks', line: 'complete' },
    ],
    canAccept: NO_CHILDREN,
  },
  base: { quickActions: OPEN_QUICK, icon: () => glassIconOf('base'), thumbnail: NO_THUMBNAIL, actions: NO_ACTIONS, canAccept: NO_CHILDREN },
  // A board's thumbnail is rendered by the browser and set by the server (PUT /api/items/{id}/thumbnail); it is read like a file's.
  whiteboard: { quickActions: OPEN_QUICK, icon: () => glassIconOf('whiteboard'), thumbnail: blobThumbnail, actions: NO_ACTIONS, canAccept: NO_CHILDREN },
  // A smart folder is a saved question: it holds rules, never items, and its primary action is editing them.
  smart: { quickActions: OPEN_QUICK, icon: () => glassIconOf('smart'), thumbnail: NO_THUMBNAIL, actions: () => [{ id: 'edit-rules', label: 'Edit rules', line: 'filter' }], canAccept: NO_CHILDREN },
  // An album lists photos that live elsewhere: it accepts no children (drops of photos are references, see the album drop target).
  album: { quickActions: OPEN_QUICK, icon: () => glassIconOf('album'), thumbnail: NO_THUMBNAIL, actions: NO_ACTIONS, canAccept: NO_CHILDREN, acceptsReference: (target, dragged) => !isSmartExcerpt(target.excerpt) && isAlbumMedia(dragged) },
  file: {
    // Photos and videos: peek, favorite, add to an album, save.
    quickActions: (item) => (isAlbumMedia(item) ? ['preview', 'star', 'album', 'download'] : ['preview', 'share', 'star', 'download']),
    icon: (item) => glassIconOf(fileFamilyOf(item)),
    thumbnail: blobThumbnail,
    // Photos and videos can be added to an album, from a menu or Quick Look; a spreadsheet or CSV can become a base.
    actions: (item) => [
      ...(isAlbumMedia(item) ? [{ id: 'add-to-album', label: 'Add to album…', line: 'albums' as const }] : []),
      ...(isTabularFile(item) ? [{ id: 'import-as-base', label: 'Turn into a base…', line: 'bases' as const }] : []),
    ],
    canAccept: NO_CHILDREN,
  },
};

/** A page's views; a type without a view shows a placeholder at /i/$id. */
const pageSlots: Pick<ItemTypeDef, 'View' | 'Skeleton' | 'Preview' | 'Embed'> = {
  Skeleton: PageSkeleton,
  View: lazyView(() => import('@/features/pages/PageView')),
  Preview: lazy(() => import('@/features/pages/PageSlots').then((m) => ({ default: m.PreviewSlot }))),
  Embed: lazy(() => import('@/features/pages/PageSlots').then((m) => ({ default: m.EmbedSlot }))),
};

// Every slot below is lazy, so the view code loads when it is used.
// The album page is warmed from the Albums page, its cards and the pane's album rows, so an open does not wait on a Suspense reveal.
const AlbumView = preloadableLazy(() => import('@/features/drive/photos/albums/AlbumView').then((m) => m.AlbumView));

const slots: Partial<Record<ItemType, Pick<ItemTypeDef, 'View' | 'Skeleton' | 'preloadView' | 'Preview' | 'Embed' | 'Tile'>>> = {
  page: pageSlots,
  // Files: the preview registry (items/preview) picks the viewer; compact in the side panel; the full view is Quick Look (/i/<id> opens it).
  file: {
    Preview: lazy(() => import('./preview/FileViewer').then((m) => ({ default: m.FilePreview }))),
    Embed: lazy(() => import('./preview/FileViewer').then((m) => ({ default: m.FileEmbed }))),
  },
  tasks: {
    View: lazyView(() => import('@/features/tasks/TaskListView').then((m) => ({ default: m.TaskListView }))),
    Preview: lazy(() => import('@/features/tasks/TaskListPreview').then((m) => ({ default: m.TaskListPreview }))),
    Embed: lazy(() => import('@/features/tasks/TaskListEmbed').then((m) => ({ default: m.TaskListEmbed }))),
    Tile: lazy(() => import('@/features/tasks/TaskListTile').then((m) => ({ default: m.TaskListTile }))),
  },
  // Bases: the grid and its views are one lazy chunk; the preview is the view tabs and the first rows.
  base: {
    View: lazyView(() => import('@/features/bases/BaseView').then((m) => ({ default: m.BaseView }))),
    Preview: lazy(() => import('@/features/bases/BasePreview').then((m) => ({ default: m.BasePreview }))),
    Embed: lazy(() => import('@/features/bases/BaseEmbed').then((m) => ({ default: m.BaseEmbed }))),
  },
  smart: {
    View: lazyView(() => import('@/features/smart/SmartView').then((m) => ({ default: m.SmartView }))),
    Preview: lazy(() => import('@/features/smart/SmartPreview').then((m) => ({ default: m.SmartPreview }))),
    Embed: lazy(() => import('@/features/smart/SmartEmbed').then((m) => ({ default: m.SmartEmbed }))),
  },
  album: {
    View: AlbumView,
    preloadView: AlbumView.preload,
    Preview: lazy(() => import('@/features/drive/photos/albums/AlbumPreview').then((m) => ({ default: m.AlbumPreview }))),
    Embed: lazy(() => import('@/features/drive/photos/albums/AlbumEmbed').then((m) => ({ default: m.AlbumEmbed }))),
  },
  // The view and the embed carry Excalidraw, so each loads as its own chunk; the preview is only an image.
  whiteboard: {
    View: lazyView(() => import('@/features/whiteboards/WhiteboardView').then((m) => ({ default: m.WhiteboardView }))),
    Preview: lazy(() => import('@/features/whiteboards/WhiteboardPreview').then((m) => ({ default: m.WhiteboardPreview }))),
    Embed: lazy(() => import('@/features/whiteboards/WhiteboardEmbed').then((m) => ({ default: m.WhiteboardEmbed }))),
  },
};

/** Copy link for every type; Versions where the type keeps a history. */
function menuActionsOf(type: ItemType): ItemTypeDef['menuActions'] {
  const versions: ItemAction[] = type === 'file' || ITEM_TYPE_SPECS[type].versioned ? [{ id: 'versions', label: 'Versions', line: 'versions' }] : [];
  return (item) => {
    // A page folder is its index page: Versions and the Markdown export are that page's, with the same labels as any page.
    const pageFolder = type === 'folder' && item.index !== '';
    const markdown: ItemAction[] = type === 'page' || pageFolder ? [{ id: 'export-markdown', label: 'Export as Markdown', line: 'extract' }] : [];
    const folderVersions: ItemAction[] = pageFolder ? [{ id: 'versions', label: 'Versions', line: 'versions' }] : [];
    return [{ id: 'copy-link', label: 'Copy link', line: 'copylink' }, ...versions, ...folderVersions, ...markdown];
  };
}

const defs: Readonly<Record<ItemType, ItemTypeDef>> = Object.fromEntries(
  ITEM_TYPES.map((type) => [type, { ...ITEM_TYPE_SPECS[type], acceptsReference: NO_REFERENCES, menuActions: menuActionsOf(type), ...ui[type], ...slots[type] }]),
) as Record<ItemType, ItemTypeDef>;

/** Native types, in manifest order (the ones with a package extension). */
const nativeTypes = ITEM_TYPES.filter((t) => ITEM_TYPE_SPECS[t].extension !== null);

/** Loads the full views of the types people open most (task lists, pages), so opening one does not wait behind a Suspense fallback. */
export function preloadItemViews(): void {
  for (const type of ['tasks', 'page'] as const) void defs[type].View?.preload?.();
}

export function getTypeDef(type: ItemType): ItemTypeDef {
  return defs[type];
}

/**
 * Item record fields a client may write, tracked with HLCs so concurrent edits to different fields both survive.
 * Everything else on an item (path, size, counters, thumbnails, ...) belongs to the server and is overwritten from
 * its responses. `parent` is not here: it changes only through the move operation.
 */
const ITEM_FIELDS = ['name', 'icon', 'color', 'cover', 'tags', 'order', 'viewSettings'] as const;

/**
 * Per-type CRDT field lists. A task list keeps its sections and view settings in `doc`, which merges as one field;
 * page and whiteboard documents have their own merges (blocks, elements) and are not field-tracked.
 */
const crdtFields: Readonly<Record<ItemType, readonly string[]>> = {
  folder: ITEM_FIELDS,
  page: ITEM_FIELDS,
  tasks: [...ITEM_FIELDS, 'doc'],
  whiteboard: ITEM_FIELDS,
  // A base's document (schema and views) merges key by key (docMerge 'keyed'); its rows are records of their own.
  base: ITEM_FIELDS,
  smart: [...ITEM_FIELDS, 'doc'],
  album: [...ITEM_FIELDS, 'doc'],
  file: ITEM_FIELDS,
};

/** The fields of an item of this type that merge field by field. */
export function getCrdtFields(type: ItemType): readonly string[] {
  return crdtFields[type];
}

/**
 * How the sync engine merges an item's document: block by block (pages), element by element (whiteboards), key by key
 * (a base's fields and views), as one field (task lists, whose tasks are separate records, and smart folders, whose rules are one document), or not at all (no document).
 */
export type DocMerge = 'blocks' | 'elements' | 'keyed' | 'whole' | null;

const docMerges: Readonly<Record<ItemType, DocMerge>> = {
  folder: null,
  page: 'blocks',
  tasks: 'whole',
  whiteboard: 'elements',
  base: 'keyed',
  smart: 'whole',
  album: 'whole',
  file: null,
};

export function docMergeOf(type: ItemType): DocMerge {
  return docMerges[type];
}

/** The types whose items are always synced to the device (sync policy `full`). */
export const FULLY_SYNCED_TYPES: readonly ItemType[] = ITEM_TYPES.filter((t) => ITEM_TYPE_SPECS[t].syncPolicy === 'full');

/** The types synced as a skeleton: only while they contain native items or nothing at all. */
export const SKELETON_SYNCED_TYPES: readonly ItemType[] = ITEM_TYPES.filter((t) => ITEM_TYPE_SPECS[t].syncPolicy === 'skeleton');

/**
 * Whether an item belongs to the offline sync set: native items always, folders only when their subtree holds
 * native items or holds no bytes at all (a new, empty folder, or one that holds only empty folders: a folder made on
 * the device must not vanish from it when the server confirms it), files and other folders never. `size` is the
 * folder's subtree size, kept by deltas; a zero-byte file only makes the device keep one folder row it did not need.
 */
export function inSyncSet(item: { type: ItemType; nativeCount?: number; size?: number }): boolean {
  switch (ITEM_TYPE_SPECS[item.type].syncPolicy) {
    case 'full':
      return true;
    case 'skeleton':
      return (item.nativeCount ?? 0) > 0 || item.size === 0;
    case 'lazy':
      return false;
  }
}

/** Whether items of the type hold other items (folders). */
export function isContainerType(type: ItemType): boolean {
  return defs[type].container;
}

/** Whether the type belongs to a dedicated view (Pages, Tasks, Whiteboards) rather than the drive alone. */
/** The section a type belongs to (Drive, Photos, Pages, Tasks, Whiteboards, Bases), for the section's own picture. */
export function dedicatedViewOf(type: ItemType): ItemTypeSpec['dedicatedView'] {
  return defs[type].dedicatedView;
}

export function inDedicatedView(type: ItemType, view: ItemTypeSpec['dedicatedView']): boolean {
  return defs[type].dedicatedView === view;
}

/** Whether items of the type are uploaded files: content in a blob, previewed by the viewers, opened in Quick Look. */
export function hasBlob(type: ItemType): boolean {
  return defs[type].storage === 'blob';
}

/** The types whose full view draws its own title row (icon and name buttons); their breadcrumb stays plain text. */
const TITLE_ROW_TYPES: ReadonlySet<ItemType> = new Set<ItemType>(['base']);

/** Whether the type's view has a title row of its own, so the docked bar's last crumb does not carry the icon and rename buttons. */
export function hasOwnTitleRow(type: ItemType): boolean {
  return TITLE_ROW_TYPES.has(type);
}

/** Whether items of the type keep their content in the database. */
export function isNativeType(type: ItemType): boolean {
  return defs[type].storage === 'doc';
}

/** The extension of a page with subpages (`.dpages`), from the page type's registry entry. */
export const PAGE_FOLDER_EXTENSION = ITEM_TYPE_SPECS.page.containerExtension ?? '';

/** The native extension a name ends in (ignoring case), or null. Requires something before the extension. */
function nativeTypeOfName(name: string): ItemType | null {
  const lower = name.toLowerCase();
  for (const type of nativeTypes) {
    const ext = ITEM_TYPE_SPECS[type].extension;
    if (ext !== null && lower.length > ext.length && lower.endsWith(ext)) return type;
  }
  return null;
}

/**
 * The type a file name implies: a native extension gives that type, anything else is a plain file.
 * Folders cannot be inferred from a name.
 */
export function typeFromName(name: string): ItemType {
  return nativeTypeOfName(name) ?? 'file';
}

/** The name with its type's extension, as the server stores it (`Budget` becomes `Budget.dpage`). Names that already end in it are kept. */
export function withExtension(name: string, type: ItemType): string {
  const ext = ITEM_TYPE_SPECS[type].extension;
  if (ext === null || name.toLowerCase().endsWith(ext)) return name;
  return `${name}${ext}`;
}

/**
 * Splits a name into its base and its extension ("Budget.dpage" -> "Budget", ".dpage"), for dimming the extension and for renaming only the base.
 * Native extensions always split; files split at the last dot when something precedes it; folders have no extension.
 */
export function splitExtension(name: string, type: ItemType): { base: string; ext: string } {
  // A page folder is listed under its index page's file name (`Budget.dpages` or `Budget.dpage`, see pageFolders.ts), so a folder's name splits too when it carries one of those extensions.
  const lower = name.toLowerCase();
  if (PAGE_FOLDER_EXTENSION !== '' && lower.length > PAGE_FOLDER_EXTENSION.length && lower.endsWith(PAGE_FOLDER_EXTENSION)) {
    return { base: name.slice(0, name.length - PAGE_FOLDER_EXTENSION.length), ext: name.slice(name.length - PAGE_FOLDER_EXTENSION.length) };
  }
  if (type === 'folder' && nativeTypeOfName(name) !== 'page') return { base: name, ext: '' };
  const native = nativeTypeOfName(name);
  const nativeExt = native === null ? null : ITEM_TYPE_SPECS[native].extension;
  if (nativeExt !== null) return { base: name.slice(0, name.length - nativeExt.length), ext: name.slice(name.length - nativeExt.length) };
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? { base: name.slice(0, dot), ext: name.slice(dot) } : { base: name, ext: '' };
}

/** Where a name is shown: Drive's file views (list, grid, info pane) show the extension; everywhere else native items show only their base name. */
export type NameContext = 'drive' | 'app';

/**
 * What a name shows in a context. Native items (`.dpage`, `.dtasks`, ...) hide their extension outside Drive's file views;
 * uploaded files (`photo.jpg`) and plain folders always keep theirs. `ext` is what to draw dimmed after `text`.
 */
export function displayName(name: string, type: ItemType, context: NameContext = 'app'): { text: string; ext: string } {
  const { base, ext } = splitExtension(name, type);
  if (context === 'app' && isNativeExtension(ext)) return { text: base, ext: '' };
  return { text: base, ext };
}

/** Whether an extension is one of the native ones (`.dpage`, `.dpages`, ...). */
function isNativeExtension(ext: string): boolean {
  const lower = ext.toLowerCase();
  return lower !== '' && (lower === PAGE_FOLDER_EXTENSION || nativeTypes.some((t) => ITEM_TYPE_SPECS[t].extension === lower));
}

/** A name with a native extension removed, for text that has the name but not the type (activity lines). Other names are returned unchanged. */
export function withoutNativeExtension(name: string): string {
  const { text, ext } = displayName(name, nativeTypeOfName(name) ?? 'file');
  return text + ext;
}

/** The name as people read it outside Drive's file views: native extensions removed, uploaded files unchanged. */
export function shownName(name: string, type: ItemType, context: NameContext = 'app'): string {
  const { text, ext } = displayName(name, type, context);
  return text + ext;
}

/** The part of a name that renaming edits and that matching (quick add's `#list`) uses: the name without its extension. */
export function baseName(item: NamedItem): string {
  return splitExtension(item.name, item.type).base;
}
