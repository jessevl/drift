/**
 * @file quickRows.tsx
 * @description The root rows that lead a pane's quick-access list: the Drive root (the top node of the folder tree) and "Home" (the Pages home).
 * Kept apart from the panes so the current-route rule is unit-testable; each is current only on its own route, not on the pages below it.
 * Used by: DrivePane, PagesPane.
 */
import { createElement } from 'react';
import { ItemGlyph } from '@/items/ItemGlyph';
import { itemHref } from '@/items/hrefs';
import type { Item } from '@/items/types';
import type { TreeRowData } from '../tree/treeKeys';
import type { LineName } from '@frameer/icons/LineIcon';
import { PaneIcon } from './PaneParts';

const isRoute = (pathname: string, route: string) => pathname === route || pathname === `${route}/`;

/** The root is the top node of the folder tree and takes drops: dropping items on it moves them to the workspace root. */
export function driveRootRow(pathname: string, label = 'My Drive', count = 0): TreeRowData {
  return { key: 'drive-root', depth: 0, label, href: '/drive', icon: <PaneIcon name="mydrive" />, current: isRoute(pathname, '/drive'), ...(count > 0 ? { count } : {}), drop: { id: '', name: label, container: null } };
}

/** The starred pages as flat rows, each opening its page. */
export function starredPageRows(pages: readonly Item[], currentId: string | null): TreeRowData[] {
  return pages.map((item) => ({
    key: `starred-${item.id}`,
    depth: 0,
    label: item.name,
    nameType: item.type,
    href: itemHref(item.id),
    icon: createElement(ItemGlyph, { item, size: 'sm' }),
    item,
    current: item.id === currentId,
  }));
}

export function pagesHomeRow(pathname: string): TreeRowData {
  return { key: 'pages-home', depth: 0, label: 'Home', href: '/pages', icon: <PaneIcon name="home" />, current: isRoute(pathname, '/pages') };
}

/** The Drive pane's first link: Home (`/`), the same place the Drift mark leads. The tree's root row is the bare root (`/drive`). */
export function driveHomeRow(pathname: string): TreeRowData {
  return { key: 'drive-home', depth: 0, label: 'Home', href: '/', icon: <PaneIcon name="home" />, current: pathname === '/' };
}

/** Recent, Starred and Shared: the lists that span every item type. Built here so every pane that lists them agrees. */
export function sharedQuickRows(pathname: string): TreeRowData[] {
  const row = (key: string, label: string, href: string, icon: LineName): TreeRowData => ({ key, depth: 0, label, href, icon: <PaneIcon name={icon} />, current: isRoute(pathname, href) });
  return [row('recent', 'Recent', '/drive/recent', 'recent'), row('starred', 'Starred', '/drive/starred', 'star'), row('shared', 'Shared', '/drive/shared', 'shared')];
}
