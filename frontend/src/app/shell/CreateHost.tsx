/**
 * @file CreateHost.tsx
 * @description Renders the create chooser while `createSheetStore` is open: a bottom sheet on a phone (the + button), the add menu at its anchor on the desktop (a bar's chevron). It works out the places from the route, starts on the preset place or on the side (inside or next to a page) used last in this view, and runs the chosen entry there. Choose… asks the place picker for a folder and adds it as a chip.
 * Used by: the app shell (mounted once).
 */
import { useMemo, useState } from 'react';
import { useLocation } from '@tanstack/react-router';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { baseName } from '@/items/registry';
import { isPageFolder } from '@/items/pageFolders';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { placesOfWorkspace, useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { withVisited } from '@/stores/selectors/tree';
import { CreateChooser } from './CreateChooser';
import { CAMERA_ENTRY, createMenu, mainActionOf, type CreateMenuEntry } from './createActions';
import { chosenPlace, placesFor, type CreatePlace } from './createPlaces';
import { useCreate } from './useCreate';

export function CreateHost() {
  const open = useCreateSheetStore((s) => s.open);
  // Mounted only while open, so every opening starts from the route and the preset.
  return open ? <CreateChooserHost /> : null;
}

function CreateChooserHost() {
  const { anchor, preset, hide } = useCreateSheetStore();
  const phone = useIsMobile();
  const { pathname } = useLocation();
  const { run, view } = useCreate();
  const synced = useItemsStore(selectSnapshot);
  const visited = useVisitedFoldersStore((s) => s.byId);
  // Folders with only files are not synced; the ones opened this session can still be places.
  const snapshot = useMemo(() => withVisited(synced, visited), [synced, visited]);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const recent = useRecentPlacesStore((s) => placesOfWorkspace(s, workspace));
  const side = useRecentPlacesStore((s) => s.pageSideByView[view]);
  const [picked] = useState<CreatePlace | null>(preset);

  const routePlaces = useMemo(() => placesFor(pathname, snapshot, recent), [pathname, snapshot, recent]);
  // A preset or picked place leads the row, unless the route already offers the same folder.
  const places = useMemo(() => {
    if (!picked) return routePlaces;
    const same = routePlaces.find((place) => (picked.parent !== undefined ? place.parent === picked.parent : place.pageId === picked.pageId));
    return same ? routePlaces : [picked, ...routePlaces.filter((place) => place.kind !== 'recent' || place.parent !== picked.parent)];
  }, [picked, routePlaces]);

  const [chosenKey, setChosenKey] = useState<string | null>(null);
  const preferred = picked ? places.find((place) => (picked.parent !== undefined ? place.parent === picked.parent : place.pageId === picked.pageId)) : places.find((place) => place.kind === side);
  const chosen = places.find((place) => place.key === chosenKey) ?? preferred ?? places[0];

  const lastAdd = recent.lastAdd;
  const againHint = useMemo(() => {
    if (!phone || !lastAdd) return undefined;
    const folder = lastAdd.parent === '' ? undefined : snapshot.byId[lastAdd.parent];
    if (lastAdd.parent !== '' && (!folder || folder.deleted)) return undefined;
    return `${lastAdd.entry.label} in ${folder ? baseName(folder.index ? (snapshot.byId[folder.index] ?? folder) : folder) : 'Drive'}`;
  }, [phone, lastAdd, snapshot]);

  if (!chosen) return null;
  // On Tasks the sheet is "Something else" from the task form, so its main thing is a task list rather than another task.
  // A page, or a page with subpages, holds only pages: then a new page is all there is to make.
  const onlyPages = chosen.kind === 'inside' || (chosen.item !== undefined && isPageFolder(chosen.item));
  // In the Drive on a phone the big action is Upload and the camera comes first below it (a photo of a letter), then New folder.
  const phoneDrive = phone && view === 'drive' && !onlyPages;
  const main = onlyPages ? mainActionOf('pages') : phoneDrive ? (createMenu().find((entry) => entry.type === 'upload') ?? mainActionOf(view)) : view === 'tasks' ? (createMenu().find((entry) => entry.type === 'tasks') ?? mainActionOf(view)) : mainActionOf(view);
  const rest = onlyPages ? [] : createMenu().filter((entry) => entry.id !== main.id);
  const entries = phoneDrive ? [CAMERA_ENTRY, ...rest.filter((entry) => entry.type === 'folder'), ...rest.filter((entry) => entry.type !== 'folder')] : rest;

  const runEntry = (entry: CreateMenuEntry) => {
    if (chosen.kind === 'inside' || chosen.kind === 'next') useRecentPlacesStore.getState().setPageSide(view, chosen.kind);
    hide();
    void run(entry, { place: chosen });
  };

  const chooseOther = () => {
    hide();
    useDestinationPickerStore.getState().requestChoose('Where should it go?', (folderId) => {
      const place = chosenPlace(withVisited(selectSnapshot(useItemsStore.getState()), useVisitedFoldersStore.getState().byId), folderId);
      useCreateSheetStore.getState().show({ ...(anchor ? { anchor } : {}), preset: place });
    });
  };

  const chooser = (
    <CreateChooser
      layout={phone ? 'sheet' : 'panel'}
      places={places}
      chosen={chosen}
      onChoose={(place) => setChosenKey(place.key)}
      onChooseOther={chooseOther}
      main={main}
      entries={entries}
      onRun={runEntry}
      {...(againHint ? { againHint } : {})}
    />
  );

  if (phone) {
    return (
      <FloatingPanel anchor={{ x: 0, y: 0 }} onClose={hide} label="Add" sheet header={<p className="text-base font-semibold">Add</p>}>
        {chooser}
      </FloatingPanel>
    );
  }
  return (
    <FloatingPanel anchor={anchor ?? { x: window.innerWidth - 600, y: 64 }} onClose={hide} label="Add" className="!max-w-none !p-0 overflow-hidden">
      {chooser}
    </FloatingPanel>
  );
}
