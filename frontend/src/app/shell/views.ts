/**
 * @file views.ts
 * @description The views of the app (what the rail lists, plus Settings, whose gear sits at the rail's foot) and which view a path belongs to. Photos has its own entry; an album opens in it (the registry's `dedicatedView`). Home (`/`) is the drive's root, so it belongs to the Drive and the rail's Drive entry leads there.
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedSidebar.tsx (the view switching)
 *
 * Used by: the rail, the panes, the stage header, the command palette.
 */
import { ITEM_TYPE_SPECS, type ItemType } from '@/generated/itemTypes';
import type { LineName } from '@frameer/icons/LineIcon';

export type ViewId = 'drive' | 'photos' | 'pages' | 'tasks' | 'whiteboards' | 'bases' | 'settings';

export interface ViewDef {
  id: ViewId;
  label: string;
  /** Where the rail entry leads. */
  to: string;
  /** The Drift line icon of the rail and the phone tab bar. */
  line: LineName;
  /** Whether the view has a pane next to the rail. */
  hasPane: boolean;
}

const DEDICATED: Record<ViewId, Omit<ViewDef, 'id'>> = {
  drive: { label: 'Drive', to: '/', line: 'drive', hasPane: true },
  photos: { label: 'Photos', to: '/drive/photos', line: 'photos', hasPane: true },
  pages: { label: 'Pages', to: '/pages', line: 'pages', hasPane: true },
  tasks: { label: 'Tasks', to: '/tasks', line: 'tasks', hasPane: true },
  whiteboards: { label: 'Whiteboards', to: '/whiteboards', line: 'whiteboards', hasPane: true },
  bases: { label: 'Bases', to: '/bases', line: 'bases', hasPane: true },
  // Not in the rail's list: its gear sits at the foot of the rail. Its pane lists the sections.
  settings: { label: 'Settings', to: '/settings', line: 'settings', hasPane: true },
};

/** The rail's order after Search. Photos sits next to Drive: its albums are items of the `photos` view in the registry. */
const ORDER: readonly ViewId[] = ['drive', 'photos', 'pages', 'tasks', 'whiteboards', 'bases'];

/** Every view the rail lists. */
export const VIEWS: readonly ViewDef[] = ORDER.map((id) => ({ id, ...DEDICATED[id] }));

export function getView(id: ViewId): ViewDef {
  return VIEWS.find((view) => view.id === id) ?? { id, ...DEDICATED[id] };
}

/** The view an item opens in: the dedicated view of its type. */
export function viewOfItemType(type: ItemType): ViewId {
  return ITEM_TYPE_SPECS[type].dedicatedView;
}

/**
 * The view a path belongs to. `/i/<id>` has no view of its own; pass the item's type to place it, otherwise it counts as the drive.
 */
export function viewOfPath(pathname: string, itemType?: ItemType): ViewId {
  const first = pathname.split('/').filter(Boolean)[0];
  switch (first) {
    case 'pages':
    case 'tasks':
    case 'whiteboards':
    case 'bases':
    case 'settings':
      return first;
    case 'drive':
      // Photos, its albums and memories live under /drive/photos.
      return pathname.split('/').filter(Boolean)[1] === 'photos' ? 'photos' : 'drive';
    case 'i':
      return itemType ? viewOfItemType(itemType) : 'drive';
    default:
      return 'drive';
  }
}

/** Settings and its sections (`/settings`, `/settings/<section>`). */
export function isSettingsPath(pathname: string): boolean {
  return pathname === '/settings' || pathname.startsWith('/settings/');
}

/** The id in `/i/<id>`, or null. */
export function itemIdOfPath(pathname: string): string | null {
  const match = /^\/i\/([^/]+)/.exec(pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/** The folder in `/drive/f/<id>`, or null. */
export function folderIdOfPath(pathname: string): string | null {
  const match = /^\/drive\/f\/([^/]+)/.exec(pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export const TASK_FILTERS = ['inbox', 'today', 'upcoming', 'all'] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];

export function isTaskFilter(value: string): value is TaskFilter {
  return (TASK_FILTERS as readonly string[]).includes(value);
}
