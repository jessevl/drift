/**
 * @file createActions.ts
 * @description What the create button can make from where the user is: the main action for the current view, the menu of every creatable type, and the folder new items go to.
 * Based on planneer@a73f6b2:frontend/src/components/layout/FloatingActionBar.tsx (the create menu)
 *
 * From a dedicated view, new items go to that type's system folder (Pages, Tasks, Whiteboards). From the drive they go
 * to the folder being shown. Creating goes through the items store, so it works offline.
 * Used by: the create button, the panes' "+" buttons, the command palette.
 */
import type { LucideIcon } from '@/items/icons/lucide';
import type { KindKey } from '@frameer/icons/kinds';
import { glassIconOf } from '@/items/icons/glassComponents';
import { ITEM_TYPES, type ItemType } from '@/generated/itemTypes';
import { emptyBaseDoc } from '@/items/bases/types';
import { isContainerType, isNativeType } from '@/items/registry';
import type { Item } from '@/items/types';
import { useSyncStore } from '@/stores/syncStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import type { OfficeKind } from '@/api/officeApi';
import type { ItemsSnapshot } from '@/stores/selectors/tree';
import { folderIdOfPath, itemIdOfPath, viewOfPath, type ViewId } from './views';

export interface CreateTarget {
  view: ViewId;
  /** The folder new items go to; '' is the workspace root. */
  parent: string;
}

/** The system folder of a kind (`pages`, `tasks`, `whiteboards`, `bases`), when it is synced. */
export function systemFolder(snapshot: ItemsSnapshot, system: string): Item | undefined {
  return Object.values(snapshot.byId).find((item) => item.system === system && !item.deleted);
}

/**
 * The id of a system folder for a create that must not land at the drive root. The folder arrives with the first sync, so
 * a create right after load waits for it (up to `timeoutMs`) instead of reading an empty store; '' only when it never comes.
 */
export function resolveSystemFolderId(system: string, timeoutMs = 3000): Promise<string> {
  const find = (): string | undefined => systemFolder(selectSnapshot(useItemsStore.getState()), system)?.id;
  const now = find();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = (id: string) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(id);
    };
    const unsubscribe = useItemsStore.subscribe(() => {
      const id = find();
      if (id) finish(id);
    });
    const timer = setTimeout(() => finish(''), timeoutMs);
  });
}

const SYSTEM_OF_VIEW: Partial<Record<ViewId, string>> = { pages: 'pages', tasks: 'tasks', whiteboards: 'whiteboards', bases: 'bases' };

/** Where a new item goes from the current path. */
export function createTarget(pathname: string, snapshot: ItemsSnapshot): CreateTarget {
  const itemId = itemIdOfPath(pathname);
  const item = itemId ? snapshot.byId[itemId] : undefined;
  const view = viewOfPath(pathname, item?.type);

  if (view === 'drive') {
    const folderId = folderIdOfPath(pathname);
    // Opened a file or page from the drive: its folder.
    if (item) return { view, parent: isContainerType(item.type) ? item.id : item.parent };
    return { view, parent: folderId ?? '' };
  }
  const system = SYSTEM_OF_VIEW[view];
  return { view, parent: (system ? systemFolder(snapshot, system)?.id : undefined) ?? '' };
}

export interface CreateMenuEntry {
  id: string;
  label: string;
  /** The glass icon kind the entry is drawn with (every entry has one). */
  glass: KindKey;
  /** The item type this makes; a task and the two uploads are not item types. */
  type: ItemType | 'task' | 'upload' | 'upload-folder' | 'camera' | `office-${OfficeKind}`;
  disabled?: boolean;
  hint?: string;
}

const TYPE_LABELS: Partial<Record<ItemType, { label: string; glass: KindKey }>> = {
  page: { label: 'Page', glass: 'page' },
  tasks: { label: 'Task list', glass: 'tasks' },
  whiteboard: { label: 'Whiteboard', glass: 'whiteboard' },
  base: { label: 'Base', glass: 'base' },
  smart: { label: 'Smart folder', glass: 'smart' },
  folder: { label: 'Folder', glass: 'folder' },
};

/** The documents an editor can start blank: all three, since the built-in editor edits each of them. They need a connection (the server writes the blank file). */
function officeEntries(): CreateMenuEntry[] {
  const online = useSyncStore.getState().isOnline;
  const kinds: Array<{ kind: OfficeKind; label: string; glass: KindKey }> = [
    { kind: 'docx', label: 'Document', glass: 'document' },
    { kind: 'xlsx', label: 'Spreadsheet', glass: 'sheet' },
    { kind: 'pptx', label: 'Presentation', glass: 'slides' },
  ];
  return kinds.map(({ kind, label, glass }) => ({ id: `new-${kind}`, label, glass, type: `office-${kind}`, disabled: !online, ...(online ? {} : { hint: 'Needs a connection' }) }));
}

/** Every type a user can make by hand (native types and folders; files come from uploads), plus a task and upload. */
export function createMenu(): CreateMenuEntry[] {
  const types = ITEM_TYPES.filter((type) => isNativeType(type) || isContainerType(type));
  return [
    ...types.flatMap((type) => {
      const entry = TYPE_LABELS[type];
      return entry ? [{ id: `new-${type}`, label: entry.label, glass: entry.glass, type } satisfies CreateMenuEntry] : [];
    }),
    { id: 'new-task', label: 'Task', glass: 'task', type: 'task' },
    ...officeEntries(),
    { id: 'upload', label: 'Upload files', glass: 'upload', type: 'upload' },
    { id: 'upload-folder', label: 'Upload folder', glass: 'uploadfolder', type: 'upload-folder' },
  ];
}

/** The phone's Take photo: the camera opens and the picture is uploaded to the place. Not in the desktop menu. */
export const CAMERA_ENTRY: CreateMenuEntry = { id: 'camera', label: 'Take photo', glass: 'image', type: 'camera' };

/** The main action's entry for a view, taken from the menu. */
export function mainActionOf(view: ViewId): CreateMenuEntry {
  const wanted: CreateMenuEntry['type'] = view === 'drive' ? 'folder' : view === 'photos' ? 'upload' : view === 'tasks' ? 'task' : view === 'whiteboards' ? 'whiteboard' : view === 'bases' ? 'base' : 'page';
  return createMenu().find((entry) => entry.type === wanted) ?? { id: 'new-file', label: 'New item', glass: 'page', type: 'page' };
}

/** What the main button shows before it is clicked: the registry icon of the type it makes and a "New page"-style name. */
export function mainActionDisplay(view: ViewId): { label: string; icon: LucideIcon } {
  const entry = mainActionOf(view);
  return { label: newLabelOf(entry), icon: entryIcon(entry) };
}

/** The icon of a create entry: always its glass icon. */
export function entryIcon(entry: CreateMenuEntry): LucideIcon {
  return glassIconOf(entry.glass);
}

/** "New page"; an upload reads as itself ("Upload files"), not as something new. */
export function newLabelOf(entry: CreateMenuEntry): string {
  return entry.type === 'upload' || entry.type === 'upload-folder' ? entry.label : `New ${entry.label.toLowerCase()}`;
}

/** The name a new item starts with. */
export const DEFAULT_NAMES: Record<ItemType, string> = {
  folder: 'New folder',
  page: 'Untitled',
  tasks: 'New list',
  whiteboard: 'Untitled board',
  base: 'Untitled base',
  smart: 'New smart folder',
  album: 'New album',
  file: 'Untitled',
};

/** The starting document of a native type (only task lists need one; the server fills in the others). */
export const DEFAULT_DOCS: Partial<Record<ItemType, unknown>> = {
  tasks: { sections: [], viewSettings: {} },
  // A base starts with a Name field and a grid view. The ids are the same in every new base, which is fine: field ids are unique within a base.
  base: emptyBaseDoc(),
};
