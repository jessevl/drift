/**
 * @file ItemOverlays.tsx
 * @description Renders, once for the whole app, everything the item actions open: the context and row menus, the tag and color pickers, the destination picker, the delete confirmation, the share dialog and the drop hint.
 * Based on planneer@a73f6b2:frontend/src/hooks/usePageContextMenu.tsx
 *
 * Rows and tiles only say "open a menu for these items here" (itemMenuStore); this host turns that into UI, so a menu
 * is the same wherever it was asked for.
 * Used by: the app shell.
 */
import { lazy, Suspense, useEffect, useMemo } from 'react';
import { preloadable } from './preview/preloadable';
import { collectTags } from './filters';
import { buildItemMenu } from './actions/itemMenu';
import { forOpenPage } from './actions/openPageMenu';
import { useLiveItems } from './actions/lookup';
import { addTag, removeTag, setColor, setIcon } from './actions/operations';
import { useItemCommands } from './actions/useItemCommands';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { DropHint } from './dnd/DropHint';
import { FloatingPanel } from './ui/FloatingPanel';
import { IconColorPicker } from './ui/IconColorPicker';
import { MenuList } from './ui/MenuList';
import { MenuSheetHeader } from './ui/MenuSheetHeader';
import { PickerShell } from './PickerShell';
import { loadFolders } from './pickerFolders';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { TagPicker } from './ui/TagPicker';
import { useAlbumPickerStore } from '@/stores/albumPickerStore';
import { useImportRequestStore } from '@/stores/importRequestStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useLocationStore } from '@/stores/locationStore';
import { useNewAlbumStore } from '@/stores/newAlbumStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useOfflineStore } from '@/stores/offlineStore';
import { useSyncStore } from '@/stores/syncStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { shownName } from '@/items/registry';
import { opensInOfficeEditor } from './office/officeSupport';

// Both open rarely and weigh on the first load (picker tree, link and request panels), so they load on first use.
// Move to / Copy to open inside the click: fetched while idle, and again as the item menu opens (a menu is the way to Move to), and rendered without suspending (React holds a Suspense fallback for 300 ms).
// Should the chunk still be loading, the shell stands in and keeps what is typed.
const DestinationPicker = preloadable(() => import('./DestinationPicker').then((m) => m.DestinationPicker));
// The Photos dialogs are fetched while idle and render without suspending once loaded (preloadable.ts): a first open that waited on a chunk was held back by React for 300 ms.
const AlbumPicker = preloadable(() => import('./albums/AlbumPicker').then((m) => m.AlbumPicker));
const SetLocationDialog = preloadable(() => import('./location/SetLocationDialog').then((m) => m.SetLocationDialog));
const NewAlbumDialog = preloadable(() => import('./albums/NewAlbumDialog').then((m) => m.NewAlbumDialog));
const ShareDialog = lazy(() => import('./sharing/ShareDialog').then((m) => ({ default: m.ShareDialog })));
// "Turn into a base…" on a spreadsheet: the bases import, a lazy chunk of its own (with the worker and SheetJS behind it).
const ImportFromDrive = lazy(() => import('@/features/bases/transfer/ImportFromDrive').then((m) => ({ default: m.ImportFromDrive })));

function ItemMenu() {
  const overlay = useItemMenuStore((s) => s.overlay);
  const close = useItemMenuStore((s) => s.close);
  const commands = useItemCommands();
  const states = useItemStateStore((s) => s.byItem);
  const byId = useItemsStore((s) => s.byId);
  const offlineMarks = useOfflineStore((s) => s.marks);
  const items = useLiveItems(overlay?.items ?? []);
  const online = useSyncStore((s) => s.isOnline);
  const phone = useIsMobile();
  const menuOpen = overlay?.kind === 'menu';
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  // Move to is one click away: its chunk and the root's folders load while the menu is read.
  useEffect(() => {
    if (!menuOpen) return;
    void DestinationPicker.preload().catch(() => undefined);
    if (workspace) void loadFolders(workspace, '').catch(() => undefined);
  }, [menuOpen, workspace]);

  const entries = useMemo(() => {
    const list = overlay
        ? [...overlay.extra, ...buildItemMenu(items, {
            commands,
            anchor: overlay.anchor,
            isStarred: (id) => states[id]?.starred === true,
            isOffline: (id) => offlineMarks[id] !== undefined,
            parentOf: (item) => byId[item.parent],
            office: { opens: opensInOfficeEditor, online },
          }).map((entry, index) => (index === 0 && overlay.extra.length > 0 ? { ...entry, divider: true } : entry))]
        : [];
    return overlay?.openPage ? forOpenPage(list) : list;
  }, [overlay, items, commands, states, byId, offlineMarks, online]);

  if (!overlay || overlay.kind !== 'menu') return null;
  // An entry that opens a picker (Tag, Color) has already replaced the menu by the time the list reports "done"; closing then would shut the picker it just opened.
  const closeMenu = () => {
    if (useItemMenuStore.getState().overlay?.kind === 'menu') close();
  };
  return (
    <FloatingPanel
      anchor={overlay.anchor}
      onClose={close}
      label={items.length === 1 ? `Actions for ${items[0] ? shownName(items[0].name, items[0].type, overlay.names) : 'item'}` : `Actions for ${items.length} items`}
      role="menu"
      className="w-[284px]"
      sheet={phone}
      header={<MenuSheetHeader items={items} compact={!phone} names={overlay.names} />}
    >
      <MenuList entries={entries} onDone={closeMenu} />
    </FloatingPanel>
  );
}

function TagOverlay() {
  const overlay = useItemMenuStore((s) => s.overlay);
  const close = useItemMenuStore((s) => s.close);
  const byId = useItemsStore((s) => s.byId);
  const items = useLiveItems(overlay?.items ?? []);
  const known = useMemo(() => collectTags(Object.values(byId)), [byId]);

  if (!overlay || overlay.kind !== 'tag') return null;
  return (
    <FloatingPanel anchor={overlay.anchor} onClose={close} label="Tags" autoFocus={false}>
      <TagPicker items={items} known={known} onAdd={(tag) => void addTag(items, tag)} onRemove={(tag) => void removeTag(items, tag)} />
    </FloatingPanel>
  );
}

function ColorOverlay() {
  const overlay = useItemMenuStore((s) => s.overlay);
  const close = useItemMenuStore((s) => s.close);
  const items = useLiveItems(overlay?.items ?? []);

  if (!overlay || overlay.kind !== 'color') return null;
  const first = items[0];
  return (
    // The icon picker sets its own 400px width, past the panel's 320px menu cap.
    <FloatingPanel anchor={overlay.anchor} onClose={close} label={items.length === 1 ? "Choose an icon" : "Choose a color"} className="!max-w-none">
      <IconColorPicker
        icon={items.length === 1 ? (first?.icon ?? '') : ''}
        color={first?.color ?? ''}
        showIcon={items.length === 1}
        onColor={(color) => void setColor(items, color)}
        onIcon={(icon) => void setIcon(items, icon)}
      />
    </FloatingPanel>
  );
}

export function ItemOverlays() {
  // Fetched once the app is idle (within 2 s at the latest), so an early M rarely sees the frame.
  useEffect(() => {
    const load = () => void Promise.all([DestinationPicker.preload(), AlbumPicker.preload(), SetLocationDialog.preload(), NewAlbumDialog.preload()]).catch(() => undefined);
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(load, { timeout: 2000 });
      return () => cancelIdleCallback(id);
    }
    const handle = window.setTimeout(load, 2000);
    return () => window.clearTimeout(handle);
  }, []);
  const pickerOpen = useDestinationPickerStore((s) => s.open);
  const shareOpen = useShareDialogStore((s) => s.item !== null);
  const albumPickerOpen = useAlbumPickerStore((s) => s.photos.length > 0);
  const newAlbumOpen = useNewAlbumStore((s) => s.request !== null);
  const locationOpen = useLocationStore((s) => s.request !== null);
  const importOpen = useImportRequestStore((s) => s.request !== null);
  return (
    <>
      <ItemMenu />
      <TagOverlay />
      <ColorOverlay />
      <ConfirmDeleteModal />
      <Suspense fallback={<PickerShell />}>{pickerOpen ? <DestinationPicker /> : null}</Suspense>
      <Suspense fallback={null}>
        {shareOpen ? <ShareDialog /> : null}
        {albumPickerOpen ? <AlbumPicker /> : null}
        {newAlbumOpen ? <NewAlbumDialog /> : null}
        {locationOpen ? <SetLocationDialog /> : null}
        {importOpen ? <ImportFromDrive /> : null}
      </Suspense>
      <DropHint />
    </>
  );
}
