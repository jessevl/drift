/**
 * @file itemMenu.tsx
 * @description The list of actions for one item or a selection: Open, Open in new tab, Rename, Move to, Copy to, Make a copy, Star, Tag, Color, Info, Delete, plus what the item's type adds through the registry. The context menu, the row `…` menu and the selection pill read this one list.
 * Based on planneer@a73f6b2:frontend/src/hooks/usePageContextMenu.tsx and components/pages/PageActionsMenu.tsx
 *
 * Several items offer the actions that make sense for all of them (no Open, Rename or Info).
 * Used by: ItemOverlays (context and row menus), tests.
 */
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import type { MenuEntry } from '../ui/MenuList';
import { getTypeDef, hasBlob, isAlbumMedia, isNativeType, type QuickActionId } from '../registry';
import { toHue } from '@frameer/lib/hues';
import { onPhotosPage } from '../photosPage';
import type { Item } from '../types';
import type { ItemCommands } from './useItemCommands';
import type { PanelAnchor } from '../ui/anchor';
import { albumMenu } from '../albums/albumMenu';
import { canSendCopy, sendFiles } from './sendFiles';

/** The modifier key as the shortcut hints spell it. */
const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

/** A menu entry's Drift line drawing: it takes the row's text color and plays its gesture when the row is hovered. */
const icon = (name: LineName) => <LineIcon name={name} size={18} inherit />;

/** What the actions a type adds through the registry run, by id (their label and drawing come from the registry). */
const TYPE_ACTIONS: Record<string, (commands: ItemCommands, item: Item) => void> = {
  'add-subpage': (commands, item) => commands.addSubpage(item),
  demote: (commands, item) => commands.demote(item),
  'manage-sections': (commands, item) => commands.manageSections(item),
  'edit-rules': (commands, item) => commands.editRules(item),
  'new-smart': (commands, item) => commands.newSmartInside(item),
  'add-to-album': (commands, item) => commands.addToAlbum([item]),
  'import-as-base': (commands, item) => commands.importAsBase(item),
  'clear-completed': (commands, item) => commands.clearCompleted(item),
};

/** What the registry's menu actions run, by id (their label and drawing come from the registry). */
const MENU_ACTIONS: Record<string, (commands: ItemCommands, item: Item) => void> = {
  'copy-link': (commands, item) => commands.copyLink(item),
  versions: (commands, item) => commands.versions(item),
  'export-markdown': (commands, item) => commands.exportMarkdown(item),
};

/** Whether "Extract here" applies: an uploaded file that is a zip by extension or type. */
function isZipFile(item: Item): boolean {
  return hasBlob(item.type) && (/\.zip$/i.test(item.name) || item.mime === 'application/zip');
}

/** Whether a multi-selection action applies: every selected item must qualify, otherwise the entry is left out. */
function appliesToAll(items: readonly Item[], applies: (item: Item) => boolean): boolean {
  return items.length > 0 && items.every(applies);
}

/** "Edit" for a file the document editor opens. */
function officeEntry(item: Item, context: MenuContext): MenuEntry[] {
  if (!context.office?.opens(item)) return [];
  return [{ id: 'open-in-editor', label: 'Edit', icon: icon('pages'), onSelect: () => context.commands.openInEditor(item), disabled: !context.office?.online, hint: context.office?.online ? undefined : 'Needs a connection' }];
}

/** What the menu needs to know besides the items. */
export interface MenuContext {
  commands: ItemCommands;
  /** Where the tag and color pickers open. */
  anchor: PanelAnchor;
  /** Ids the user starred. */
  isStarred: (id: string) => boolean;
  /** Whether a photo's star is called Favorite with the heart (Photos); Drive says Star with the star for everything. Left out, it follows the page the menu opens on. */
  favorites?: boolean;
  /** Ids the user marked "available offline". */
  isOffline: (id: string) => boolean;
  /** The folder an item is in, when known (the registry decides page-folder actions on it). */
  parentOf: (item: Item) => Item | undefined;
  /** The document editor: whether it opens a file, and whether a connection exists (it needs one to take the lock). */
  office?: { opens: (item: Item) => boolean; online: boolean };
}

/** The icon and label of each quick action; the quick row of a menu is these four, picked by the type. */
const QUICK: Record<QuickActionId, { icon: LineName; label: string }> = {
  preview: { icon: 'quickview', label: 'Preview' },
  open: { icon: 'open', label: 'Open' },
  new: { icon: 'folder', label: 'New folder' },
  share: { icon: 'share', label: 'Share' },
  star: { icon: 'star', label: 'Star' },
  album: { icon: 'albums', label: 'Album' },
  download: { icon: 'download', label: 'Download' },
};

/**
 * The quick row of the menu: the type's four for one item; for a selection, those that make sense for every item and
 * act on all of them (Star and Download).
 */
export function quickActionsOf(items: readonly Item[]): QuickActionId[] {
  const first = items[0];
  if (!first) return [];
  if (items.length === 1) return getTypeDef(first.type).quickActions(first);
  return ['star', 'download'];
}

/** The actions of the given items, in the order every menu shows them: quick row, open, edit, organise, share, type extras, destructive last. */
export function buildItemMenu(items: readonly Item[], context: MenuContext): MenuEntry[] {
  const first = items[0];
  if (!first) return [];
  const { commands, anchor } = context;
  // An album has its own short menu (Open, Rename, Set cover, Share, Download, Delete).
  if (items.length === 1 && first.type === 'album') return albumMenu(first, commands);
  const one = items.length === 1 ? first : null;
  const starred = items.every((item) => context.isStarred(item.id));
  // System folders (Pages, Tasks, ...) keep their names and cannot be deleted.
  const locked = items.some((item) => item.system !== '');

  const quickIds = quickActionsOf(items);
  // One flag, two names: Photos calls a photo's star its favorite and draws the heart; Drive says Star, with the star, for every item.
  const media = (context.favorites ?? onPhotosPage()) && items.every(isAlbumMedia);
  const runQuick: Record<QuickActionId, () => void> = {
    preview: () => one && commands.preview(one),
    open: () => one && commands.open(one),
    new: () => one && commands.newFolderIn(one),
    share: () => one && commands.share(one),
    star: () => commands.toggleStar(items, false, media),
    album: () => commands.addToAlbum(items),
    download: () => commands.download(items),
  };
  const entries: MenuEntry[] = quickIds.map((id) => {
    const spec = QUICK[id];
    const label = id === 'star' ? (media ? (starred ? 'Unfavorite' : 'Favorite') : starred ? 'Unstar' : 'Star') : spec.label;
    return { id: id === 'album' ? 'add-to-album' : id, label, icon: icon(id === 'star' && media ? 'heart' : spec.icon), onSelect: runQuick[id], quick: true };
  });
  const has = (id: QuickActionId) => quickIds.includes(id);

  if (one) {
    entries.push(
      ...(has('open') ? [] : [{ id: 'open', label: 'Open', icon: icon('open'), onSelect: () => commands.open(one), hint: '↵' }]),
      ...officeEntry(one, context),
      { id: 'rename', label: 'Rename', icon: icon('rename'), onSelect: () => commands.rename(one), disabled: locked, hint: 'F2', divider: true },
    );
  }
  entries.push(
    { id: 'move-to', label: 'Move to…', icon: icon('moveto'), onSelect: () => commands.moveTo(items), disabled: locked, heading: one ? undefined : `${items.length} items` },
    ...(one && canSendCopy(one) ? [{ id: 'send-copy', label: 'Send a copy', icon: icon('share'), onSelect: () => void sendFiles([one]) }] : []),
    { id: 'duplicate', label: 'Make a copy', icon: icon('copy'), onSelect: () => commands.duplicate(items), disabled: locked },
    { id: 'tag', label: 'Tag…', icon: icon('tag'), onSelect: () => commands.tag(items, anchor), divider: true },
  );
  // Copy link and Versions come from the registry; they belong to one item.
  if (one) {
    for (const extra of getTypeDef(one.type).menuActions(one)) {
      const run = MENU_ACTIONS[extra.id];
      if (run) entries.push({ id: extra.id, label: extra.label, icon: icon(extra.line), onSelect: () => run(commands, one) });
    }
  }
  // Color and icon belong to the types that can be styled; a mixed selection offers it only when it holds nothing else.
  if (appliesToAll(items, (item) => getTypeDef(item.type).styleable)) {
    entries.push(
      { id: 'color', label: one ? 'Icon and color…' : 'Color…', icon: icon('palette'), onSelect: () => commands.color(items, anchor) },
      { id: 'color-row', label: 'Color', onSelect: () => undefined, swatches: { value: toHue(first.color) ?? '', onPick: (hue) => commands.setColor(items, hue) } },
    );
  }

  // The long tail lives behind "More": the top level stays at eleven rows or fewer.
  const more: MenuEntry[] = [];
  if (one) more.push({ id: 'open-new-tab', label: 'Open in new tab', icon: icon('opentab'), onSelect: () => commands.openInNewTab(one) });
  if (one && !has('share')) more.push({ id: 'share', label: 'Share…', icon: icon('share'), onSelect: () => commands.share(one) });
  more.push(
    { id: 'copy', label: 'Copy', icon: icon('clipboard'), onSelect: () => commands.stash(items, 'copy'), hint: `${MOD} C` },
    { id: 'cut', label: 'Cut', icon: icon('cut'), onSelect: () => commands.stash(items, 'cut'), disabled: locked, hint: `${MOD} X` },
    { id: 'copy-to', label: 'Copy to…', icon: icon('copyto'), onSelect: () => commands.copyTo(items) },
  );
  // Photos and videos join albums; a selection offers it when every item is one (a single item gets it from its type's actions below).
  if (!one && appliesToAll(items, isAlbumMedia)) more.push({ id: 'add-to-album', label: 'Add to album…', icon: icon('albums'), onSelect: () => commands.addToAlbum(items) });
  // Files and folders can be kept on the device; native items are synced anyway, and a page folder is a page. A base is the exception: its rows are copied only on request.
  if (appliesToAll(items, (item) => (!isNativeType(item.type) || item.type === 'base') && item.index === '')) {
    const kept = items.every((item) => context.isOffline(item.id));
    more.push({ id: 'offline', label: kept ? 'Remove offline copy' : 'Make available offline', icon: icon(kept ? 'offlineoff' : 'offline'), onSelect: () => commands.toggleOffline(items) });
  }
  more.push({ id: 'compress', label: 'Compress to zip', icon: icon('archive'), onSelect: () => commands.compress(items) });
  if (one && isZipFile(one)) more.push({ id: 'extract', label: 'Extract here', icon: icon('extract'), onSelect: () => commands.extract(one) });
  // Each type adds its own actions through the registry.
  if (one) {
    const extras = getTypeDef(one.type).actions(one, { parent: context.parentOf(one) });
    for (const extra of extras) {
      const run = TYPE_ACTIONS[extra.id];
      if (!run || (extra.id === 'add-to-album' && has('album'))) continue;
      // Add subpage sits in the main list, next to Make a copy, where a page's author looks for it.
      if (extra.id === 'add-subpage') {
        const at = entries.findIndex((entry) => entry.id === 'duplicate');
        entries.splice(at + 1, 0, { id: extra.id, label: extra.label, icon: icon(extra.line), onSelect: () => run(commands, one) });
        continue;
      }
      more.push({ id: extra.id, label: extra.label, icon: icon(extra.line), onSelect: () => run(commands, one) });
    }
  }
  entries.push({ id: 'more', label: 'More', icon: icon('more'), onSelect: () => undefined, submenu: more, divider: true });
  if (one) entries.push({ id: 'info', label: 'Info', icon: icon('info'), onSelect: () => commands.info(one) });

  entries.push({ id: 'delete', label: 'Move to Trash', icon: icon('trash'), onSelect: () => commands.trash(items), danger: true, disabled: locked, divider: true, hint: 'Del' });
  return entries;
}
