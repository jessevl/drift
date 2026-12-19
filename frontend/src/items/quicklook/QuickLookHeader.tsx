/**
 * @file QuickLookHeader.tsx
 * @description The top bar of Quick Look, one row on every screen (a phone's bar holds only close, the heart, Share, Info and More, so the date and place read in full; the title is cut in the middle and keeps its extension): close, then the title with its facts (a photo or video is titled by when and where it was taken, "12 Sep 2026 · Utrecht", with the file name, size and folder under it; anything else by its name); in the middle the viewer's tools (a photo's zoom and rotate, portalled in by the viewer through `toolsRef`; hidden on a phone, where a pinch zooms); on the right the favourite heart (F), Edit (photos: edit mode, E), Share (an icon on a phone) and Delete (with the toast's Undo) on a desktop, the Info drawer toggle (I) and More, which holds the rest (Add to album, version history, Open in new tab on a desktop, Download, and on a phone Delete). An office file has its editor tool beside the heart, and native items an Open button. A PDF's or comic's pages, zoom and rotate are in the control pill under the document. Light controls on the near-black backdrop.
 * Used by: QuickLook.
 */
import { useEffect } from 'react';
import { useRouter } from '@tanstack/react-router';
import { usePhoneWidth } from '@frameer/components/ui/FloatingSurface';
import { FilePenLine, Heart, Info, Star, Pencil, Share2, Trash2, X } from '@/items/icons/lucide';
import { downloadItems, setStarred } from '@/items/actions/operations';
import { isMedia, takenDayLabel } from '@/app/shell/panels/infoFacts';
import { usePhotoPlace } from '@/items/location/usePhotoPlace';
import { useItemStateStore } from '@/stores/itemStateStore';
import { deleteShown } from './deleteShown';
import { QuickLookMore } from './QuickLookMore';
import { hrefOf } from '@/items/hrefs';
import { ItemGlyph } from '@/items/ItemGlyph';
import { getTypeDef, hasBlob, isAlbumMedia, isContainerType } from '@/items/registry';
import { onPhotosPage } from '../photosPage';
import type { Item } from '@/items/types';
import { QuickLookTitle } from './QuickLookTitle';
import { countLabel, formatBytes } from '@/lib/format';
import { useAlbumPickerStore } from '@/stores/albumPickerStore';
import { useOfficePresenceStore } from '@/stores/officePresenceStore';
import { openInOfficeEditor } from '@/items/office/openInOfficeEditor';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { usePhotosContextStore } from '@/stores/photosContextStore';
import { editorNames, opensInOfficeEditor } from '@/items/office/officeSupport';
import { useItemMeta, useLocationName, useVersionLabel } from './useItemFacts';
import { dimensionsLabel } from '@/app/shell/panels/infoFacts';

// On a phone the button is a 44 px target and the 36 px circle is drawn behind it.
const PHONE_TARGET = 'max-sm:isolate max-sm:h-11 max-sm:w-11 max-sm:bg-transparent max-sm:hover:bg-transparent max-sm:before:absolute max-sm:before:inset-1 max-sm:before:-z-10 max-sm:before:rounded-full max-sm:before:bg-white/10 max-sm:hover:before:bg-white/20';
/** A file looked at in Quick Look counts as opened, as on its own page, so Recent lists it. A short dwell keeps a held arrow key from recording every file it passes. */
function useRecordPreviewed(id: string): void {
  useEffect(() => {
    const timer = window.setTimeout(() => useItemStateStore.getState().recordOpened(id), 300);
    return () => window.clearTimeout(timer);
  }, [id]);
}

const TOOL = `relative flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/85 hover:bg-white/20 hover:text-white ${PHONE_TARGET} disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none`;
const PILL = 'flex h-9 items-center rounded-full px-3.5 text-[13.5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
/** A pressed toggle is coral, the color of the current state. */
const PRESSED = 'sm:!bg-[color-mix(in_srgb,var(--coral)_28%,transparent)] max-sm:before:!bg-[color-mix(in_srgb,var(--coral)_28%,transparent)] !text-white';

interface HeaderProps {
  item: Item;
  infoOpen: boolean;
  onToggleInfo: () => void;
  /** Files with a history can open the version scrubber. */
  historyOpen: boolean;
  onToggleHistory?: (() => void) | undefined;
  /** Photos the editor opens: turns Quick Look into edit mode. */
  onEdit?: (() => void) | undefined;
  onClose: () => void;
  /** Takes the element the viewer puts its tools in (the middle of the bar). */
  toolsRef?: ((el: HTMLDivElement | null) => void) | undefined;
}

export function QuickLookHeader({ item, infoOpen, onToggleInfo, historyOpen, onToggleHistory, onEdit, onClose, toolsRef }: HeaderProps) {
  const router = useRouter();
  const phone = usePhoneWidth();
  const location = useLocationName(item);
  useRecordPreviewed(item.id);
  const version = useVersionLabel(item);
  const media = isMedia(item);
  const day = media ? takenDayLabel(item) : null;
  const place = usePhotoPlace(item);
  const size = isContainerType(item.type) ? (item.nativeCount + item.lazyCount > 0 ? countLabel(item.nativeCount + item.lazyCount) : '') : item.size > 0 ? formatBytes(item.size) : '';
  // One flag, two names: a photo or video opened from Photos is a favorite (heart); everything else, and anything opened from Drive, is starred (star).
  // The address changes to the file's own when Quick Look opens over a tile, so "opened from Photos" is what the Photos context remembers.
  const fromPhotos = usePhotosContextStore((s) => s.origin?.items.some((photo) => photo.id === item.id) ?? false);
  const favorite = isAlbumMedia(item) && (fromPhotos || onPhotosPage());
  // A photo is known by when and where it was taken only inside Photos; in Drive it is a file, titled by its name.
  const dated = day !== null && favorite;
  const placeName = place?.label.split(',')[0]?.trim() ?? '';
  const heading = dated ? [day, placeName].filter(Boolean).join(' · ') : null;
  const resolution = dimensionsLabel(useItemMeta(item));
  const meta = [size, media ? resolution : null, location, version].filter(Boolean).join(' · ');
  // The editor opens offline too, read-only: nothing could be saved.
  const office = opensInOfficeEditor(item);
  const editors = useOfficePresenceStore((c) => c.byItem[item.id]) ?? [];
  const starred = useItemStateStore((s) => s.byItem[item.id]?.starred === true);
  const locked = item.system !== '';
  const FlagIcon = favorite ? Heart : Star;
  const share = () => useShareDialogStore.getState().open(item);
  const remove = () => void deleteShown(item);
  const album = getTypeDef(item.type).actions(item, {}).some((action) => action.id === 'add-to-album');

  return (
    // One row on every screen. The sides grow alike from nothing, so the viewer's tools sit in the middle of the bar until the right side needs more room.
    <div className="flex h-16 w-full flex-none items-center gap-3 px-[18px] text-white max-sm:h-14 max-sm:gap-1.5 max-sm:px-2.5">
      <div className="flex min-w-0 flex-1 basis-0 items-center gap-3 max-sm:gap-1.5">
        <button type="button" aria-label="Close Quick Look" onClick={onClose} className={`${TOOL} flex-none`}>
          <X className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
        </button>
        <div className="flex min-w-0 items-center gap-3 max-sm:flex-1">
          <span className="flex-none max-sm:hidden">
            <ItemGlyph item={item} size="round" />
          </span>
          <div className="min-w-0">
            {heading ? (
              <>
                <p data-testid="quicklook-heading" className="truncate text-[15px] font-medium leading-[18px] text-white">
                  {/* The date first, the place after it (it is the part that gives way on a narrow phone); the line under keeps all its room for the file name. */}
                  <span className="flex-none">{day}</span>
                  {placeName ? <span>{` · ${placeName}`}</span> : null}
                </p>
                <p className="truncate text-[12px] leading-4 text-white/60">
                  <span className="flex min-w-0">
                    <span data-testid="quicklook-title" className="flex min-w-0 flex-shrink">
                      <QuickLookTitle name={item.name} type={item.type} />
                    </span>
                    {meta ? <span className="flex-none whitespace-pre max-sm:hidden">{` · ${meta}`}</span> : null}
                  </span>
                </p>
              </>
            ) : (
              <>
                <p data-testid="quicklook-title" className="text-[15px] font-medium leading-[18px] text-white">
                  <QuickLookTitle name={item.name} type={item.type} />
                </p>
                <p className="truncate text-[12px] leading-4 text-white/60">{meta}</p>
              </>
            )}
          </div>
        </div>
        {editors.length > 0 ? (
          <span data-testid="editing-facepile" title={`Being edited by ${editorNames(editors)}`} aria-label={`Being edited by ${editorNames(editors)}`} className="ml-2 flex flex-none items-center -space-x-1.5">
            {editors.slice(0, 3).map((editor) => (
              <span key={editor.user} aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--coral-line)] bg-white/10 text-[11px] font-medium text-white">
                {(editor.name || '?').slice(0, 1).toUpperCase()}
              </span>
            ))}
          </span>
        ) : null}
      </div>
      <div ref={toolsRef} data-testid="quicklook-viewer-tools" className="flex flex-none items-center empty:hidden" />
      <div role="toolbar" aria-label="Quick Look tools" className="flex flex-1 basis-0 items-center justify-end gap-2 max-sm:flex-none max-sm:basis-auto max-sm:gap-0">
        {office ? (
          // An office file's main tool: the editor.
          <button
            type="button"
            aria-label="Open in editor"
            title="Open in editor"
            onClick={() => openInOfficeEditor(item.id, (href) => router.history.push(href))}
            className={TOOL}
          >
            <FilePenLine className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
          </button>
        ) : null}
        {hasBlob(item.type) ? null : (
          <button
            type="button"
            aria-label="Open in editor"
            title="Open in editor"
            onClick={() => {
              onClose();
              router.history.push(hrefOf(item));
            }}
            className={`${PILL} bg-white font-semibold text-black hover:bg-white/90`}
          >
            Open
          </button>
        )}
        <button
          type="button"
          aria-label={favorite ? (starred ? 'Remove from favorites' : 'Add to favorites') : starred ? 'Unstar' : 'Star'}
          title={favorite ? (starred ? 'Remove from favorites (F)' : 'Add to favorites (F)') : starred ? 'Unstar (F)' : 'Star (F)'}
          aria-keyshortcuts="F"
          aria-pressed={starred}
          onClick={() => void setStarred([item], !starred, false, favorite)}
          className={`${TOOL} ${starred ? PRESSED : ''}`}
        >
          <FlagIcon className="h-[18px] w-[18px]" strokeWidth={starred ? 0 : 1.7} fill={starred ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
        {onEdit && !phone ? (
          <button type="button" onClick={onEdit} aria-label="Edit" aria-keyshortcuts="E" title="Edit (E)" className={`${PILL} gap-1.5 bg-white/10 font-semibold text-white hover:bg-white/20 relative max-sm:justify-center max-sm:px-0 ${PHONE_TARGET}`}>
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {/* Phones show the pencil alone: the bar has no room for the word. */}
            <span className="max-sm:hidden">Edit</span>
          </button>
        ) : null}
        {phone ? (
          // One tap from the bar, not More then Share: close, heart, Share, Info and More are 44 px each.
          <button type="button" aria-label="Share" title="Share" onClick={share} className={TOOL}>
            <Share2 className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" aria-label="Share" title="Share" onClick={share} className={`${PILL} gap-1.5 bg-white/10 font-semibold text-white hover:bg-white/20 relative`}>
            <Share2 className="h-4 w-4" aria-hidden="true" />
            <span>Share</span>
          </button>
        )}
        {locked ? null : (
          <button type="button" aria-label="Delete" title="Delete (Del)" aria-keyshortcuts="Delete" onClick={remove} className={`${TOOL} max-sm:hidden`}>
            <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
          </button>
        )}
        <button type="button" aria-label="Info" title="Info (I)" aria-pressed={infoOpen} onClick={onToggleInfo} className={`${TOOL} ${infoOpen ? PRESSED : ''}`}>
          <Info className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
        </button>
        <QuickLookMore
          className={TOOL}
          actions={{
            // A phone's bar keeps the heart, Share, Info and More: Edit and Delete wait here.
            edit: phone ? onEdit : undefined,
            remove: phone && !locked ? remove : undefined,
            addToAlbum: album ? () => useAlbumPickerStore.getState().request([item]) : undefined,
            history: onToggleHistory ? { on: historyOpen, toggle: onToggleHistory } : undefined,
            newTabHref: hasBlob(item.type) && !phone ? hrefOf(item) : undefined,
            download: () => downloadItems([item]),
          }}
        />
      </div>
    </div>
  );
}
