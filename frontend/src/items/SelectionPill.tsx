/**
 * @file SelectionPill.tsx
 * @description The floating pill at the bottom centre of the stage while items are selected: a coral count with "selected" and a round clear button, then Share (one item), Paste edits (Photos, after Copy edits in the photo editor), Download, Move, Tag, Star and More, a rule and Delete last in the coral ink, each with its Drift line drawing that plays its gesture on hover. Every action applies to all selected items.
 * Based on planneer@a73f6b2:frontend/src/components/tasks/BulkActionBar.tsx
 *
 * Move is one request for all items; Delete trashes every selected root; Tag opens the picker for all of them; Download
 * downloads a single file or package directly and anything else as one zip.
 * Frameer's `SelectionPill` draws the bar; this file only decides which actions an item selection has.
 * A view may add its own actions (`own`: an album's Use as cover and Remove from album) before Delete; on a phone the one marked
 * `row` takes Add to album's place among the five icons and the rest open More's sheet, first.
 * Used by: ChildrenView, PhotosView, AlbumView, CellSheet, PeopleView (the `photos` variant).
 */
import { useState } from 'react';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { SelectionPill as FrameerSelectionPill, type SelectionPillAction } from '@frameer/components';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { usePhotoEditStore } from '@/stores/photoEditStore';
import { isEditableImage } from '@/api/imageEditApi';
import { canSendFiles, sendFiles } from './actions/sendFiles';
import { PasteEditsDialog, PasteProgressPill } from './edit/photo/paste/PasteEdits';
import { anchorOf, type PanelAnchor } from './ui/anchor';
import { FloatingPanel } from './ui/FloatingPanel';
import { MenuList, type MenuEntry } from './ui/MenuList';
import type { ItemCommands } from './actions/useItemCommands';
import type { Item } from './types';

/** An action of the view the pill is in (an album's Use as cover), drawn with the pill's own. */
export interface OwnSelectionAction {
  id: string;
  label: string;
  icon: LineName;
  disabled?: boolean;
  onClick: () => void;
  /** On a phone this one sits in the row of icons, in Add to album's place; the others open from More. */
  row?: boolean;
}

interface SelectionPillProps {
  items: readonly Item[];
  commands: ItemCommands;
  onClear: () => void;
  /** Photos: only the actions that make sense for pictures (Share for one, Download, Delete), with no Move or Tag. */
  photos?: boolean;
  /** Photos: opens the album picker for the selected photos. Without it no "Add to album" is drawn. */
  onAddToAlbum?: (items: readonly Item[]) => void;
  /** Photos: opens "Set location" for the selected photos. Without it no action is drawn. */
  onSetLocation?: (items: readonly Item[]) => void;
  /** Photos: the view's own actions, before Delete. */
  own?: readonly OwnSelectionAction[];
}

const icon = (name: LineName) => <LineIcon name={name} size={20} inherit />;

export function SelectionPill(props: SelectionPillProps) {
  if (!props.photos) return <ItemSelectionPill {...props} />;
  // The paste queue outlives the selection: its pill stays while Photos is open.
  return (
    <>
      <PasteProgressPill />
      <ItemSelectionPill {...props} />
    </>
  );
}

function ItemSelectionPill({ items, commands, onClear, photos = false, onAddToAlbum, onSetLocation, own = [] }: SelectionPillProps) {
  const starred = useItemStateStore((s) => s.byItem);
  const copied = usePhotoEditStore((s) => s.copied !== null);
  const [pasting, setPasting] = useState(false);
  const [sheet, setSheet] = useState<PanelAnchor | null>(null);
  const phone = useIsMobile();
  if (items.length === 0) return null;
  const locked = items.some((item) => item.system !== '');
  const only = items.length === 1 ? items[0] : undefined;
  const allStarred = items.every((item) => starred[item.id]?.starred === true);
  const send = photos && canSendFiles();

  const actions: SelectionPillAction[] = [];
  // A phone has room for five icons: Favorite, Add to album, Share, More and Delete. The rest sit in a sheet with their words, Download first, so a selection can always be saved or sent even where the browser has no share sheet for files (S9).
  const sheetEntries: MenuEntry[] = [];
  if (photos && phone) {
    const inRow = own.find((action) => action.row);
    for (const action of own) if (action !== inRow) sheetEntries.push({ id: action.id, label: action.label, icon: icon(action.icon), disabled: action.disabled, onSelect: action.onClick });
    sheetEntries.push({ id: 'download', label: 'Download', icon: icon('download'), onSelect: () => commands.download(items) });
    if (inRow && onAddToAlbum) sheetEntries.push({ id: 'album', label: 'Add to album', icon: icon('albums'), onSelect: () => onAddToAlbum(items) });
    if (onSetLocation) sheetEntries.push({ id: 'location', label: 'Set location', icon: icon('places'), onSelect: () => onSetLocation(items) });
    if (copied && items.some((i) => isEditableImage(i.mime))) sheetEntries.push({ id: 'paste-edits', label: 'Paste edits', icon: icon('clipboard'), onSelect: () => setPasting(true) });
    actions.push({ id: 'favorite', label: allStarred ? 'Unfavorite' : 'Favorite', icon: icon('heart'), onClick: () => commands.toggleStar(items, false, true) });
    if (inRow) actions.push({ id: inRow.id, label: inRow.label, icon: icon(inRow.icon), iconOnly: true, disabled: inRow.disabled, onClick: inRow.onClick });
    else if (onAddToAlbum) actions.push({ id: 'album', label: 'Add to album', icon: icon('albums'), onClick: () => onAddToAlbum(items) });
    // Share: the phone's share sheet with the pictures themselves; without file sharing, one photo's Share dialog, several photos the sheet with Download.
    actions.push({ id: 'share', label: 'Share', icon: icon('share'), iconOnly: true, onClick: (element) => (send ? void sendFiles(items) : only ? commands.share(only) : setSheet(anchorOf(element))) });
    actions.push({ id: 'more', label: 'More actions', icon: icon('more'), iconOnly: true, onClick: (element) => setSheet(anchorOf(element)) });
    actions.push({ id: 'delete', label: 'Delete', icon: icon('trash'), danger: true, ruleBefore: true, disabled: locked, onClick: () => commands.trash(items) });
  } else {
    if (only && !send) actions.push({ id: 'share', label: 'Share', icon: icon('share'), onClick: () => commands.share(only) });
    // Photos: a heart for the whole selection (all hearted: takes them off), and Send, the phone's share sheet with the pictures themselves.
    if (photos) actions.push({ id: 'favorite', label: allStarred ? 'Unfavorite' : 'Favorite', icon: icon('heart'), onClick: () => commands.toggleStar(items, false, true) });
    if (send) actions.push({ id: 'send', label: 'Send', icon: icon('share'), onClick: () => void sendFiles(items) });
    if (photos && onAddToAlbum) actions.push({ id: 'album', label: 'Add to album', icon: icon('albums'), onClick: () => onAddToAlbum(items) });
    if (photos && copied && items.some((i) => isEditableImage(i.mime))) actions.push({ id: 'paste-edits', label: 'Paste edits', icon: icon('clipboard'), onClick: () => setPasting(true) });
    if (photos && onSetLocation) actions.push({ id: 'location', label: 'Set location', icon: icon('places'), onClick: () => onSetLocation(items) });
    // A phone's files pill is 44 px buttons and 390 px wide: Download and Tag wait in More (the item menu has both) so Delete is not cut off by the window's edge.
    if (!phone) actions.push({ id: 'download', label: 'Download', icon: icon('download'), onClick: () => commands.download(items) });
    if (!photos) {
      actions.push(
        { id: 'move', label: 'Move', icon: icon('moveto'), disabled: locked, onClick: () => commands.moveTo(items) },
        ...(phone ? [] : [{ id: 'tag', label: 'Tag', icon: icon('tag'), onClick: (element: HTMLElement) => commands.tag(items, anchorOf(element)) }]),
        { id: 'star', label: allStarred ? 'Unstar' : 'Star', icon: icon('star'), onClick: () => commands.toggleStar(items) },
        { id: 'more', label: 'More actions', icon: icon('more'), iconOnly: true, onClick: (element) => useItemMenuStore.getState().open('menu', [...items], anchorOf(element)) },
      );
    }
    own.forEach((action, index) => actions.push({ id: action.id, label: action.label, icon: icon(action.icon), disabled: action.disabled, ruleBefore: index === 0, onClick: action.onClick }));
    actions.push({ id: 'delete', label: 'Delete', icon: icon('trash'), danger: true, ruleBefore: true, disabled: locked, onClick: () => commands.trash(items) });
  }

  // Drift's pill sits above the phone's tab bar and its dock, higher than Frameer's default.
  return (
    <>
      <FrameerSelectionPill count={items.length} onClear={onClear} actions={actions} clearLabel="Clear" className={`float-surface w-max whitespace-nowrap bg-[var(--bar)]! backdrop-blur-xl backdrop-saturate-150`} />
      {sheet ? (
        <FloatingPanel anchor={sheet} onClose={() => setSheet(null)} label="More actions" role="menu" sheet header={<span className="text-sm font-medium text-[var(--ink)]">{items.length === 1 ? '1 photo' : `${items.length} photos`} selected</span>}>
          <MenuList entries={sheetEntries} onDone={() => setSheet(null)} />
        </FloatingPanel>
      ) : null}
      {pasting ? <PasteEditsDialog items={items} onClose={() => setPasting(false)} /> : null}
    </>
  );
}
