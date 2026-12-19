/**
 * @file createPlaces.ts
 * @description The places the create sheet offers from where the person is, in order: on a page, Inside this page (a subpage) and Next to it (its folder); elsewhere, Here (the folder the view makes things in); then up to three recent places not shown yet. "Choose…" (the place picker) is the sheet's own last chip.
 * A plain page has no folder of its own yet: Inside it carries `pageId`, and the page becomes a page folder when the first thing is made in it.
 * Used by: the create sheet (phone) and the create panel (desktop).
 */
import { baseName, getTypeDef, isContainerType } from '@/items/registry';
import { isPageFolder } from '@/items/pageFolders';
import type { Item } from '@/items/types';
import { recentPlaces } from '@/stores/selectors/recentPlaces';
import type { ItemsSnapshot } from '@/stores/selectors/tree';
import { createTarget } from './createActions';
import { itemIdOfPath } from './views';

export type PlaceKind = 'inside' | 'next' | 'here' | 'recent';

export interface CreatePlace {
  key: string;
  kind: PlaceKind;
  /** The chip's name. */
  label: string;
  /** The quiet line under it. */
  detail: string;
  /** How the main button and the toast say it: "inside Recipes", "in Getting started". */
  where: string;
  /** The folder new items go to ('' is the root); unset for a plain page that is not a page folder yet. */
  parent?: string;
  /** Set when `parent` is not: the page that becomes a page folder. */
  pageId?: string;
  /** The item drawn as the chip's glyph; none for the drive root. */
  item?: Item;
}

/** A page-like item: not a folder, but it takes subpages (it turns into a page folder). */
function takesSubpages(item: Item): boolean {
  return !isContainerType(item.type) && getTypeDef(item.type).canAccept('page');
}

function nameOf(snapshot: ItemsSnapshot, folderId: string): string {
  if (folderId === '') return 'Drive';
  const folder = snapshot.byId[folderId];
  return folder ? baseName(folder) : 'this folder';
}

/** A place for a folder id, as a chip. */
function folderPlace(snapshot: ItemsSnapshot, kind: PlaceKind, folderId: string, label: string, detail: string): CreatePlace {
  const name = nameOf(snapshot, folderId);
  return { key: `${kind}:${folderId}`, kind, label, detail, where: `in ${name}`, parent: folderId, item: snapshot.byId[folderId] };
}

/** A folder picked by hand (Choose…, a tree row's +) as a place. */
export function chosenPlace(snapshot: ItemsSnapshot, folderId: string, detail = 'chosen'): CreatePlace {
  const folder = snapshot.byId[folderId];
  const label = folder ? baseName(folder.index ? (snapshot.byId[folder.index] ?? folder) : folder) : nameOf(snapshot, folderId);
  return folderPlace(snapshot, 'recent', folderId, label, detail);
}

/** A plain page picked as a place (a tree row's +): things go inside it, which makes it a page folder. */
function insidePagePlace(page: Item): CreatePlace {
  const name = baseName(page);
  return { key: `inside:${page.id}`, kind: 'inside', label: name, detail: 'a subpage', where: `inside ${name}`, pageId: page.id, item: page };
}

/** The place an item stands for (a tree row's +, its long-press "Add inside…"): a folder, the folder of an index page, or a plain page; none for anything that holds nothing. */
export function placeOfItem(snapshot: ItemsSnapshot, item: Item): CreatePlace | undefined {
  if (isContainerType(item.type)) return chosenPlace(snapshot, item.id, 'chosen');
  if (!takesSubpages(item)) return undefined;
  const folder = snapshot.byId[item.parent];
  return folder && folder.index === item.id ? chosenPlace(snapshot, folder.id, 'chosen') : insidePagePlace(item);
}

export function placesFor(pathname: string, snapshot: ItemsSnapshot, recent: { used: readonly string[]; opened: readonly string[] }): CreatePlace[] {
  const places: CreatePlace[] = [];
  const itemId = itemIdOfPath(pathname);
  const open = itemId ? snapshot.byId[itemId] : undefined;
  const parentOf = (item: Item) => snapshot.byId[item.parent];

  if (open && (isPageFolder(open) || takesSubpages(open))) {
    // A page folder is the page; a page inside its own page folder is the same page.
    const folder = isPageFolder(open) ? open : parentOf(open)?.index === open.id ? parentOf(open) : undefined;
    const page = folder && folder.index ? (snapshot.byId[folder.index] ?? open) : open;
    const name = baseName(page);
    places.push({ key: 'inside', kind: 'inside', label: 'Inside this page', detail: 'a subpage', where: `inside ${name}`, ...(folder ? { parent: folder.id } : { pageId: page.id }), item: page });
    const container = folder ? folder.parent : open.parent;
    places.push(folderPlace(snapshot, 'next', container, 'Next to it', `in ${nameOf(snapshot, container)}`));
  } else {
    // An open file (a whiteboard, a PDF) makes things beside it, in the folder it is in; a folder or a section makes them in itself.
    if (open && !isContainerType(open.type)) places.push(folderPlace(snapshot, 'next', open.parent, 'Next to it', `in ${nameOf(snapshot, open.parent)}`));
    else {
      const parent = createTarget(pathname, snapshot).parent;
      places.push(folderPlace(snapshot, 'here', parent, nameOf(snapshot, parent), 'here'));
    }
  }

  const shown = new Set(places.flatMap((place) => (place.parent !== undefined ? [place.parent] : [])));
  for (const item of recentPlaces(snapshot, recent, shown, 3)) places.push(chosenPlace(snapshot, item.id, 'recent'));
  return places;
}
