/**
 * @file WhereSheet.tsx
 * @description The phone's answer to "where is this, and how do I put it elsewhere": the sheet the docked bar's title opens on an open item. It shows the item (MenuSheetHeader), the folders it is in (each opens that folder), up to three recent places to move it to in one tap, "Somewhere else…" (the move dialog), then Rename (the sheet turns into a Rename sheet: a heading, the name field, Cancel and Done, for every kind of item), Copy link and Details. The desktop's title crumb opens Move directly; a phone has no room for the crumbs, so the title does both jobs here.
 * An index page moves as its page folder, so its subpages come along (`movableOf`).
 * Used by: PhoneStageHeader.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useRouter } from '@tanstack/react-router';
import { dropRefusal } from '@/items/dnd/dropRules';
import { moveItemsTo } from '@/items/actions/operations';
import { useItemCommands } from '@/items/actions/useItemCommands';
import { RenameField } from '@/items/children/parts';
import { Folder, FolderInput, Info, Link, Pencil } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import { baseName, shownName } from '@/items/registry';
import type { Item } from '@/items/types';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { MenuSheetHeader } from '@/items/ui/MenuSheetHeader';
import { ModalFooter } from '@frameer/components';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { placesOfWorkspace, useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { isRenamingOn, useRenameStore } from '@/stores/renameStore';
import { movableOf } from '@/stores/selectors/pageFolders';
import { recentPlaces } from '@/stores/selectors/recentPlaces';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { withVisited } from '@/stores/selectors/tree';
import { useKeyboardInset } from '../useKeyboardInset';
import type { Crumb } from './crumbs';

const ICON = 'h-4 w-4';

export function WhereSheet({ item, trail, onClose }: { item: Item; trail: readonly Crumb[]; onClose: () => void }) {
  const router = useRouter();
  const commands = useItemCommands();
  const synced = useItemsStore(selectSnapshot);
  const visited = useVisitedFoldersStore((s) => s.byId);
  const snapshot = useMemo(() => withVisited(synced, visited), [synced, visited]);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const lists = useRecentPlacesStore((s) => placesOfWorkspace(s, workspace));
  const moved = movableOf(snapshot, item);
  const renaming = useRenameStore(isRenamingOn(item.id, 'sheet'));
  const { bottomInset } = useKeyboardInset();
  // The sheet closes when the rename it started ends (Enter, or leaving the field).
  const renamed = useRef(false);
  useEffect(() => {
    if (renaming) renamed.current = true;
    else if (renamed.current) onClose();
  }, [renaming, onClose]);
  // Places the item can go: not where it is, not into itself.
  const recent = useMemo(
    () => recentPlaces(snapshot, lists, new Set([moved.parent, moved.id]), 6).filter((place) => dropRefusal([moved], { id: place.id, type: place.type, path: place.path, index: place.index }, false) === null).slice(0, 3),
    [snapshot, lists, moved],
  );

  const folders = trail.filter((crumb) => !crumb.current && crumb.href);
  const entries: MenuEntry[] = [
    ...folders.map((crumb, index) => ({
      id: `in-${crumb.key}`,
      heading: index === 0 ? 'In' : undefined,
      label: crumb.label,
      nameType: crumb.nameType,
      icon: crumb.item ? <ItemGlyph item={crumb.item} size={18} /> : <Folder className={ICON} />,
      onSelect: () => {
        if (crumb.href) router.history.push(crumb.href);
      },
    })),
    ...recent.map((place, index) => ({
      id: `to-${place.id}`,
      heading: index === 0 ? 'Move to' : undefined,
      divider: index === 0 && folders.length > 0,
      label: baseName(place.index ? (snapshot.byId[place.index] ?? place) : place),
      icon: <ItemGlyph item={place} size={18} />,
      onSelect: () => {
        void moveItemsTo([moved], place.id).then((done) => {
          if (done && workspace) useRecentPlacesStore.getState().recordUse(workspace, place.id);
        });
      },
    })),
    {
      id: 'move',
      label: recent.length > 0 ? 'Somewhere else…' : 'Move to…',
      heading: recent.length === 0 ? 'Move' : undefined,
      divider: recent.length === 0 && folders.length > 0,
      icon: <FolderInput className={ICON} />,
      onSelect: () => useDestinationPickerStore.getState().request('move', [moved]),
    },
    { id: 'rename', label: 'Rename', icon: <Pencil className={ICON} />, divider: true, keepOpen: true, onSelect: () => useRenameStore.getState().start(item.id, 'sheet') },
    { id: 'copy-link', label: 'Copy link', icon: <Link className={ICON} />, onSelect: () => commands.copyLink(item) },
    { id: 'details', label: 'Details', icon: <Info className={ICON} />, onSelect: () => commands.info(item) },
  ];

  return (
    <FloatingPanel
      sheet
      anchor={{ x: 0, y: 0 }}
      onClose={onClose}
      label={renaming ? `Rename ${shownName(item.name, item.type)}` : `Where ${shownName(item.name, item.type)} is`}
      role={renaming ? 'dialog' : 'menu'}
      bottomInset={bottomInset}
      header={
        renaming ? (
          <div className="flex flex-col gap-3">
            <p className="text-base font-semibold">Rename</p>
            <RenameField item={item} className="h-11 !rounded-[var(--radius-list)] !text-base" />
          </div>
        ) : (
          <MenuSheetHeader items={[item]} />
        )
      }
    >
      {renaming ? (
        // The field saves when it loses focus, so the buttons keep it: Done then saves by leaving it, Cancel ends the rename without leaving it.
        <div className="pb-3" onMouseDown={(event) => event.preventDefault()}>
          <ModalFooter
            onCancel={() => useRenameStore.getState().stop()}
            onSubmit={() => {
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            }}
            submitLabel="Done"
          />
        </div>
      ) : (
        <MenuList entries={entries} onDone={onClose} />
      )}
    </FloatingPanel>
  );
}
