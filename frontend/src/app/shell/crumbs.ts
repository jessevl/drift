/**
 * @file crumbs.ts
 * @description The breadcrumb of the stage header: the view, the folders above the open item, and the item itself; in Settings, Settings and the open section. `crumbsBelowView` is the docked bar's trail while the pane docks: the pane's heading names the view, so the trail starts below it.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageBreadcrumbs.tsx (rebuilt on the `breadcrumbs` selector)
 *
 * Pure, so the trail can be tested without rendering.
 * Used by: the pill header.
 */
import type { ItemType } from '@/generated/itemTypes';
import type { DropTargetSpec } from '@/items/dnd/useItemDnd';
import type { GlyphSubject } from '@/items/ItemGlyph';
import { asListed, isPageFolder } from '@/items/pageFolders';
import { hasOwnTitleRow, isContainerType, splitExtension } from '@/items/registry';
import type { Item } from '@/items/types';
import { ALBUMS_HREF, DUPLICATES_HREF, MAP_HREF, MEMORIES_HREF, PEOPLE_HREF, PEOPLE_REVIEW_HREF, photosHref } from '@/lib/photosZoom';
import { breadcrumbs, type ItemsSnapshot } from '@/stores/selectors/tree';
import { SETTINGS_LABELS, isSettingsSection } from '@/features/settings/sections';
import { landingText } from './statusText';
import { folderHref, itemHref } from './tree/treeRows';
import { folderIdOfPath, getView, itemIdOfPath, viewOfPath, type ViewId } from './views';

export interface Crumb {
  key: string;
  label: string;
  /** Set when the label is an item's name, so its extension is drawn dimmed. */
  nameType?: ItemType;
  href?: string;
  /** The last crumb is the page being shown. */
  current?: boolean;
  /** Set on the last crumb when it is an item (and in Pages on every page crumb), so the header can show its glyph. */
  item?: GlyphSubject;
  /** In Pages, Tasks and Whiteboards a glyph wears the item's own icon and color, as those panes do. */
  customIcon?: boolean;
  /** Set on the current crumb outside the Drive: clicking its glyph opens the item's color and icon picker. */
  styleTarget?: Item;
  /** Set on the current crumb of an open item: its name opens Move; F2 and the pencil beside it rename (in the title row for a type that has one). */
  moveTarget?: Item;
  /** A folder crumb (or the drive root) accepts dropped items. */
  drop?: DropTargetSpec;
  /** A drive folder crumb branches: its chevron lists the folders under `parentId` ('' is the root), `currentId` marked. */
  siblings?: { parentId: string; currentId: string };
  /** The crumbs a narrow bar folded into this "…" crumb, nearest the root first; its menu lists them. */
  collapsed?: Crumb[];
  /** A quiet count after the name on those landings ("128 pages"). */
  count?: string;
  /** Read by screen readers only: the view's crumb on its own landing while the docked pane's heading shows the name. */
  unseen?: boolean;
}

/** The trail with `hide` crumbs after the first folded into one "…" crumb (the crumbs nearest the open one stay). */
export function collapseTrail(trail: readonly Crumb[], hide: number): Crumb[] {
  const count = Math.min(hide, trail.length - 2);
  if (count <= 0) return [...trail];
  const hidden = trail.slice(1, 1 + count);
  return [...trail.slice(0, 1), { key: 'collapsed', label: '…', collapsed: hidden }, ...trail.slice(1 + count)];
}

const SECTION_LABELS: Record<string, string> = { recent: 'Recent', starred: 'Starred', shared: 'Shared', trash: 'Trash', activity: 'Activity', smart: 'Smart folders' };
const FILTER_LABELS: Record<string, string> = { inbox: 'Inbox', today: 'Today', upcoming: 'Upcoming', all: 'All tasks' };

function itemCrumb(item: Item, href: string, current: boolean): Crumb {
  return { key: item.id, label: item.name, nameType: item.type, href, current, item };
}

/** Photos is a place of its own in the Drive's pane: its pages read "Photos", then Albums, Memories or the album's name. */
function photosCrumbs(trail?: { key: string; label: string; href?: string }, item?: Item): Crumb[] {
  const root: Crumb = { key: 'photos', label: 'Photos', href: photosHref('all'), current: !trail && !item };
  // An album shows its name without the extension, and its own glyph.
  if (item) return [root, { key: item.id, label: splitExtension(item.name, item.type).base, href: itemHref(item.id), current: true, item }];
  return trail ? [root, { ...trail, current: true }] : [root];
}

/** The trail for a path. Ancestors that are not synced are left out, as the selector does. */
export function crumbsFor(pathname: string, snapshot: ItemsSnapshot): Crumb[] {
  if (pathname === '/drive/photos') return photosCrumbs();
  if (pathname === ALBUMS_HREF) return photosCrumbs({ key: 'albums', label: 'Albums', href: ALBUMS_HREF });
  // A person's page names the person on its own stage; the trail stops at People.
  if (pathname === PEOPLE_HREF || pathname.startsWith(`${PEOPLE_HREF}/`)) {
    const people = { key: 'people', label: 'People', href: PEOPLE_HREF };
    if (pathname === PEOPLE_REVIEW_HREF) return [...photosCrumbs(people).map((crumb) => ({ ...crumb, current: false })), { key: 'people-review', label: 'Review matches', href: PEOPLE_REVIEW_HREF, current: true }];
    return photosCrumbs(people);
  }
  if (pathname === DUPLICATES_HREF) return photosCrumbs({ key: 'duplicates', label: 'Duplicates', href: DUPLICATES_HREF });
  if (pathname === MAP_HREF) return photosCrumbs({ key: 'places', label: 'Places', href: MAP_HREF });
  if (pathname === MEMORIES_HREF || pathname.startsWith('/drive/photos/memory/')) return photosCrumbs({ key: 'memories', label: 'Memories', href: MEMORIES_HREF });
  // A linked folder is a place of its own under the Drive (not an item); its directories are shown on the stage.
  const linked = /^\/drive\/linked\/([^/]+)\/?$/.exec(pathname);
  if (linked?.[1]) {
    const name = decodeURIComponent(linked[1]);
    return [
      { key: 'view-drive', label: 'Drive', href: '/drive' },
      { key: `linked-${name}`, label: name, current: true },
    ];
  }
  const itemId = itemIdOfPath(pathname);
  const folderId = folderIdOfPath(pathname);
  const target = itemId ?? folderId;
  const item = target ? snapshot.byId[target] : undefined;
  if (itemId && item?.type === 'album') return photosCrumbs(undefined, item);
  const view: ViewId = viewOfPath(pathname, item?.type);
  const root = getView(view);
  // Home is the drive's root with a greeting; elsewhere the drive's crumb leads to the bare root.
  if (pathname === '/') return [{ key: 'home', label: 'Home', href: '/', current: true }];
  const rootHref = view === 'drive' ? '/drive' : root.to;
  const crumbs: Crumb[] = [{ key: `view-${root.id}`, label: root.label, href: rootHref, current: !target && view !== 'tasks' && (pathname === rootHref || pathname === `${rootHref}/`) }];
  // Items can be dropped on the drive's name to move them to the workspace root.
  if (view === 'drive' && crumbs[0]) crumbs[0].drop = { id: '', name: root.label, container: null };

  const segments = pathname.split('/').filter(Boolean);
  if (!target) {
    const count = crumbs[0]?.current ? landingText(pathname, snapshot) : null;
    if (count !== null && crumbs[0]) Object.assign(crumbs[0], { count });
    const section = view === 'drive' ? SECTION_LABELS[segments[1] ?? ''] : undefined;
    if (section) crumbs.push({ key: `section-${segments[1]}`, label: section, current: true });
    else if (view === 'settings') {
      const id = segments[1] ?? '';
      if (isSettingsSection(id)) crumbs.push({ key: `settings-${id}`, label: SETTINGS_LABELS[id], current: true });
    } else if (view === 'tasks') {
      // `/tasks` on its own is Today, the landing's default.
      const filter = segments[1] ?? 'today';
      crumbs.push({ key: `filter-${filter}`, label: FILTER_LABELS[filter] ?? filter.charAt(0).toUpperCase() + filter.slice(1), current: true });
    }
    return crumbs;
  }

  if (!item) {
    crumbs.push({ key: target, label: itemId ? 'Item' : 'Folder', current: true });
    return crumbs;
  }
  for (const ancestor of breadcrumbs(snapshot, item.id)) {
    const folder = snapshot.byId[ancestor.id];
    // A page folder is its index page in every interface: the page itself shows as the last crumb, so its folder is left out,
    // and for a subpage the folder is the parent page, which opens its index.
    if (folder && isPageFolder(folder) && folder.index === item.id) continue;
    // Outside the Drive the view's own crumb already stands for the section's default system folder.
    if (folder?.system && view !== 'drive' && folder.system === view) continue;
    const listed = folder && isPageFolder(folder) ? asListed(folder) : undefined;
    const page = listed && view === 'pages' ? snapshot.byId[listed.index] : undefined;
    crumbs.push({
      ...(page ? { item: page, customIcon: true } : {}),
      key: ancestor.id,
      label: listed ? listed.name : ancestor.name,
      nameType: listed ? 'page' : ancestor.type,
      href: listed && folder ? itemHref(folder.index) : folderHref(ancestor.id),
      ...(folder && view === 'drive' && !listed ? { siblings: { parentId: folder.parent, currentId: folder.id } } : {}),
      ...(folder ? { drop: { id: folder.id, name: folder.name, container: { id: folder.id, type: folder.type, path: folder.path, index: folder.index } } } : {}),
    });
  }
  const own = item.parent ? snapshot.byId[item.parent] : undefined;
  const last = itemCrumb(item, itemId ? itemHref(item.id) : folderHref(item.id), true);
  if (hasOwnTitleRow(item.type)) {
    // The view's title row carries the icon and the name as buttons; the breadcrumb reads as plain text (Bases, Renovation, Budget tracker).
    delete last.item;
  } else if (view !== 'drive') {
    last.customIcon = true;
    last.styleTarget = item;
  } else if (!itemId && isContainerType(item.type) && !isPageFolder(item)) {
    last.siblings = { parentId: item.parent, currentId: item.id };
  }
  // Every open item's name opens Move, as the phone's title does; a drive folder's landing keeps its siblings menu.
  if (itemId) last.moveTarget = item;
  // The index page of a page folder is shown under the folder's listed name: Budget.dpages once it has subpages.
  if (own && isPageFolder(own) && own.index === item.id) last.label = asListed(own).name;
  crumbs.push(last);
  return crumbs;
}

/** Whether a crumb is the view's own (Drive, Photos, Pages, Tasks, Settings...), which the pane's heading names. Home is not: it is the drive's root with a greeting. */
const isViewCrumb = (crumb: Crumb) => crumb.key.startsWith('view-') || crumb.key === 'photos';

/**
 * The trail while the pane docks: from below the view, whose name the pane's heading carries in the same line. On the
 * view's own landing nothing is below it, so its crumb stays as the current one, for screen readers only (it titles the stage), with its count.
 */
export function crumbsBelowView(trail: readonly Crumb[]): Crumb[] {
  const [first, ...rest] = trail;
  if (!first || !isViewCrumb(first)) return [...trail];
  if (rest.length > 0) return rest;
  // Not a link: an unseen link would still take the focus.
  return [{ key: first.key, label: first.label, current: true, unseen: true, ...(first.count ? { count: first.count } : {}) }];
}
