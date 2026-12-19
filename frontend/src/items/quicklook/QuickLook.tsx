/**
 * @file QuickLook.tsx
 * @description Quick Look, styled like Google Drive's file preview: a full-screen near-black overlay with a top bar (name left, a photo's zoom and rotate in the middle, actions right), the current item large with the viewer or editor its type needs (text is editable in place; a photo turns into edit mode with Edit or E: the photo stays, the header becomes the editor's bar and the info panel its tools, until Cancel or Done returns here on the same photo), a PDF's or comic's control pill under it (page, zoom, rotate), previous/next arrows and a filmstrip of the folder's items with real thumbnails. A photo or video fills the space between the header and the filmstrip, with the arrows over its edges. Left/Right step through the items (the neighbours are preloaded), +/-/0 zoom (a photo in real pixels: 1 for 100 %, Z between fit and 100 %; see keys.ts), I toggles the info panel (the side panel's Info card on the dark token set; a bottom sheet on a phone), Esc returns a zoomed picture to fit and otherwise closes; focus is trapped inside and goes back to where it was.
 *
 * Loaded on demand by QuickLookHost, so none of it is in the main bundle.
 * Used by: QuickLookHost.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { EditorHost } from '@/items/edit/EditorHost';
import { preloadPhotoEditor } from '@/items/edit/photoEditorChunk';
import { editorKindOf } from '@/items/edit/editable';
import type { SavedPhoto } from '@/items/edit/photo/session';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from '@/items/icons/lucide';
import { showFileItem } from '@/items/versions/syncFileItem';
import { InfoCard } from '@/app/shell/panels/InfoPanel';
import { FileViewerFrame } from '@/items/preview/FileViewer';
import { ItemCard } from '@/items/preview/ItemCard';
import { FolderPreview } from '@/items/preview/FolderPreview';
import { viewerFor } from '@/items/preview/registry';
import { ViewerLoading } from '@/items/preview/viewers/shared';
import { ViewerHostContext, type ViewerHost } from '@/items/preview/viewerHost';
import { getTypeDef, hasBlob, isContainerType, shownName } from '@/items/registry';
import { isFavoriteHere } from '@/items/photosPage';
import { isPageFolder } from '@/items/pageFolders';
import type { Item } from '@/items/types';
import { setStarred } from '@/items/actions/operations';
import { useItemStateStore } from '@/stores/itemStateStore';
import { fetchItem } from '@/api/itemsApi';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { BurstBar } from './BurstBar';
import { Filmstrip } from './Filmstrip';
import { ownsKey, spaceClosesQuickLook, zoomForKey } from './keys';
import { preloadNeighbours } from './preload';
import { QuickLookHeader } from './QuickLookHeader';
import { deleteShown } from './deleteShown';
import { useSwipeNav } from './useSwipeNav';
import { VersionScrubber } from './VersionScrubber';
import { usePrefersReducedMotion } from '@frameer/hooks/useMobileDetection';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, video[controls], audio[controls], [tabindex]:not([tabindex="-1"])';

/** The item itself: files through the preview registry, native types through their `Preview` slot, folders as what they hold, anything else as a card. */
function ItemBody({ item, zoom, onZoomChange }: { item: Item; zoom: number; onZoomChange: (zoom: number) => void }) {
  if (hasBlob(item.type)) return <FileViewerFrame item={item} zoom={zoom} onZoomChange={onZoomChange} />;
  // A page folder shows its index page, the way the page itself shows.
  const Preview = getTypeDef(isPageFolder(item) ? 'page' : item.type).Preview;
  const previewId = isPageFolder(item) ? item.index : item.id;
  if (Preview) {
    return (
      <div className="mx-auto h-full w-full max-w-[900px] overflow-auto rounded-[18px] border border-[var(--line)] bg-[var(--paper)] p-5" data-testid="quicklook-pane">
        <Suspense fallback={<ViewerLoading />}>
          <Preview itemId={previewId} />
        </Suspense>
      </div>
    );
  }
  return (
    <div className="flex h-full items-center justify-center">
      {isContainerType(item.type) ? <FolderPreview item={item} /> : <ItemCard item={item} large />}
    </div>
  );
}

/** The arrows stay mounted while the item changes, so a click on one keeps the focus inside the dialog. */
function ArrowSlot({ next = false }: { next?: boolean }) {
  const index = useQuickLookStore((s) => s.index);
  const count = useQuickLookStore((s) => s.items.length);
  const step = useQuickLookStore((s) => s.step);
  const disabled = next ? index >= count - 1 : index <= 0;
  const Icon = next ? ChevronRight : ChevronLeft;
  return (
    <button
      type="button"
      aria-label={next ? 'Next item' : 'Previous item'}
      disabled={disabled}
      onClick={() => step(next ? 1 : -1)}
      // Dark glass, so the arrow reads over a bright photo as well as over the backdrop.
      className="pointer-events-auto flex h-12 w-12 flex-none items-center justify-center rounded-full bg-black/45 text-white shadow-[0_0_0_1px_rgb(255_255_255/0.12)] backdrop-blur-md hover:bg-black/65 disabled:pointer-events-none disabled:opacity-0 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
    >
      <Icon className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}

export function QuickLook() {
  const items = useQuickLookStore((s) => s.items);
  const index = useQuickLookStore((s) => s.index);
  const close = useQuickLookStore((s) => s.close);
  const step = useQuickLookStore((s) => s.step);
  const goTo = useQuickLookStore((s) => s.goTo);
  const detail = useQuickLookStore((s) => s.detail);
  const partial = useQuickLookStore((s) => s.partial);
  const dialog = useRef<HTMLDivElement>(null);
  const replaceCurrent = useQuickLookStore((s) => s.replaceCurrent);
  const [infoOpen, setInfoOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(() => useQuickLookStore.getState().history);
  const item = items[index];
  // The zoom belongs to one item (and version): the next one starts at "fit".
  const itemKey = item ? `${item.id}:${item.currentVersion}` : '';
  const [zoomed, setZoomed] = useState({ key: '', zoom: 1 });
  const zoom = zoomed.key === itemKey ? zoomed.zoom : 1;
  const setZoom = (next: number) => setZoomed({ key: itemKey, zoom: next });
  // A photo tells its true scale at fit, so the keys step in real pixels; the header holds its zoom and rotate.
  const [fitScaled, setFitScaled] = useState<{ key: string; scale: number | null }>({ key: '', scale: null });
  const fitScale = fitScaled.key === itemKey ? fitScaled.scale : null;
  const setFitScale = useCallback((scale: number | null) => setFitScaled((was) => (was.key === itemKey && was.scale === scale ? was : { key: itemKey, scale })), [itemKey]);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const host = useMemo<ViewerHost>(() => ({ tools, setFitScale }), [tools, setFitScale]);
  // Uploaded files keep versions; the scrubber walks through them.
  const hasHistory = item !== undefined && hasBlob(item.type) && item.currentVersion !== '';
  const viewer = item !== undefined && hasBlob(item.type) ? viewerFor(item) : null;
  const zoomable = viewer?.zoomable ?? false;
  // A photo or video has no pane: it takes the whole width, the arrows float over its edges.
  const fills = viewer?.layout === 'fit';
  // A photo the editor opens turns Quick Look into edit mode; the editor's code loads only then.
  const editable = item !== undefined && hasBlob(item.type) && editorKindOf(item) === 'image';
  const [editing, setEditing] = useState(false);
  // The editor's chunk is fetched while the photo is looked at, so E opens it at once.
  useEffect(() => {
    if (editable) preloadPhotoEditor();
  }, [editable]);
  const leaveEditing = (saved?: SavedPhoto) => {
    setEditing(false);
    // The new version shows at once, before the item syncs.
    if (saved && item) {
      showFileItem({ ...item, currentVersion: saved.version, name: saved.name, mime: saved.mime });
      // The saved picture has its own size and dimensions: the header must not keep the old ones until the item is reopened.
      void fetchItem(item.id).then((fresh) => {
        const shown = useQuickLookStore.getState().items.find((i) => i.id === item.id);
        if (fresh && shown && shown.currentVersion === saved.version) showFileItem(fresh);
      }, () => undefined);
    }
    queueMicrotask(() => dialog.current?.focus());
  };

  // A swipe on a photo or video steps to its neighbour (a flick down closes); not while zoomed, where a drag pans.
  const reducedMotion = usePrefersReducedMotion();
  useSwipeNav({
    element: bodyEl,
    enabled: fills && !editing && Math.abs(zoom - 1) < 1e-3,
    canPrev: index > 0,
    canNext: index < items.length - 1,
    onStep: step,
    onClose: close,
    reducedMotion,
  });

  // A toast ("Back to the original", Undo) sits above the filmstrip, not over its thumbnails. The strip is the dialog's last child, so its offset is its own height plus the dialog's bottom padding: measured when its size changes, not read from the layout on every step.
  useEffect(() => {
    const root = document.documentElement;
    const strip = dialog.current?.querySelector<HTMLElement>('[data-testid="filmstrip"]');
    let observer: ResizeObserver | undefined;
    if (strip && typeof ResizeObserver !== 'undefined') {
      const place = () => root.style.setProperty('--toast-offset', `${strip.offsetHeight + 16 + 12}px`);
      observer = new ResizeObserver(place);
      observer.observe(strip);
      place();
    }
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--toast-offset');
    };
  }, [editing]);

  // Focus moves into the dialog when it opens.
  useEffect(() => {
    dialog.current?.focus();
  }, []);

  // A control that goes away with the item (the pill's rotate button) must not take the keyboard with it: focus returns to the dialog, so Esc, I and the arrows keep working.
  useEffect(() => {
    const root = dialog.current;
    if (root && !root.contains(document.activeElement)) root.focus();
  }, [itemKey]);

  // After a toast's button (Undo) took the focus and went away, the keys land on the page: Esc still closes.
  useEffect(() => {
    const onDocumentKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const active = document.activeElement;
      // Focus on a toast button (or nowhere) is not a reason to stay open; another dialog, menu or field is.
      if (active && active !== document.body && active.closest('[role="dialog"], [role="menu"], input, textarea, [contenteditable="true"]')) return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', onDocumentKey);
    return () => document.removeEventListener('keydown', onDocumentKey);
  }, [close]);

  useEffect(() => {
    preloadNeighbours(items, index);
  }, [items, index]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      // A zoomed picture goes back to fit first; the next Esc closes.
      if (zoomable && Math.abs(zoom - 1) > 1e-3) setZoom(1);
      else close();
      return;
    }
    if (event.key === 'Tab') {
      // Focus stays inside: Tab from the last control goes to the first and back.
      const targets = [...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.offsetParent !== null || el === document.activeElement);
      const first = targets[0];
      const last = targets[targets.length - 1];
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    if (event.key === ' ' && !event.metaKey && !event.ctrlKey && !event.altKey && spaceClosesQuickLook(event.target)) {
      // Space opens Quick Look from a listing and closes it here.
      event.preventDefault();
      close();
      return;
    }
    if (ownsKey(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    const zoomTo = zoomable && !editing ? zoomForKey(event.key, zoom, fitScale) : null;
    if ((event.key === 'e' || event.key === 'E') && editable && !editing) {
      // E edits the open photo (the photo editor's own shortcut).
      event.preventDefault();
      setEditing(true);
    } else if ((event.key === 'f' || event.key === 'F') && item) {
      // F toggles the favourite heart.
      event.preventDefault();
      void setStarred([item], useItemStateStore.getState().byItem[item.id]?.starred !== true, false, isFavoriteHere(item));
    } else if (event.key === 'Delete' && item && item.system === '' && !editing) {
      event.preventDefault();
      void deleteShown(item);
    } else if (event.key === 'i' || event.key === 'I') {
      // I toggles the floating info panel.
      event.preventDefault();
      setInfoOpen((open) => !open);
    } else if (zoomTo !== null) {
      event.preventDefault();
      setZoom(zoomTo);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      goTo(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      goTo(items.length - 1);
    }
  };

  if (!item) return null;
  return createPortal(
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={`Quick Look: ${shownName(item.name, item.type)}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onMouseDown={(event) => !editing && event.target === event.currentTarget && close()}
      className={`fixed inset-0 z-[60] flex flex-col items-center gap-3 text-white outline-none ${editing ? 'bg-[rgb(8_8_8)]' : 'bg-[rgb(8_8_8)] pb-4'}`}
      data-testid="quicklook"
      data-editing={editing}
    >
      {editing ? (
        <EditorHost key={itemKey} item={item} kind="image" onClose={leaveEditing} />
      ) : (
        <>
          <QuickLookHeader
            item={item}
            infoOpen={infoOpen}
            onToggleInfo={() => setInfoOpen((open) => !open)}
            historyOpen={historyOpen}
            onToggleHistory={hasHistory ? () => setHistoryOpen((open) => !open) : undefined}
            onEdit={editable ? () => setEditing(true) : undefined}
            onClose={close}
            toolsRef={setTools}
          />
          {/* With Info open the next arrow keeps the closed layout's spacing against the card (14 + 316 px from the edge, then 12 px), and the picture stops 4 px short of the arrow as it does by the window's edge. */}
          <div className={`relative flex min-h-0 w-full flex-1 items-center justify-center gap-4 ${fills ? 'px-3' : 'px-4 sm:px-16'} ${infoOpen ? 'sm:pr-[394px]' : ''}`}>
            <div className="pointer-events-none absolute inset-y-0 left-3 z-10 flex items-center max-sm:hidden">
              <ArrowSlot />
            </div>
            <div ref={setBodyEl} className={`relative h-full min-w-0 flex-1 ${fills && Math.abs(zoom - 1) < 1e-3 ? 'touch-none' : ''}`} data-testid="quicklook-body">
              <ViewerHostContext.Provider value={host}>
                <ItemBody key={itemKey} item={item} zoom={zoom} onZoomChange={setZoom} />
              </ViewerHostContext.Provider>
            </div>
            <div className={`pointer-events-none absolute inset-y-0 z-10 flex items-center max-sm:hidden ${infoOpen ? 'right-[342px]' : 'right-3'}`}>
              <ArrowSlot next />
            </div>
            {infoOpen ? (
              // The side panel's Info card on the dark token set, as edit mode's panel: dark paper, radius 20, 14 px from the edges; a sheet from the bottom on a phone.
              <aside
                aria-label="Item info"
                className="dark absolute inset-y-3.5 right-3.5 z-10 w-[316px] max-w-[calc(100%-1.75rem)] overflow-y-auto overscroll-contain rounded-[20px] border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-[var(--shadow-float)] max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:z-20 max-sm:max-h-[72dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:rounded-t-[22px] max-sm:border-x-0 max-sm:border-b-0"
              >
                <div className="sticky top-0 z-[1] flex h-12 items-center justify-between border-b border-[var(--line)] bg-[var(--paper)] pl-[18px] pr-1.5 sm:hidden">
                  <h2 className="text-[14px] font-semibold text-[var(--ink)]">Info</h2>
                  <button
                    type="button"
                    aria-label="Close info"
                    onClick={() => setInfoOpen(false)}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                  >
                    <X className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
                  </button>
                </div>
                {/* Desktop: rows scroll under a fade to the card's paper instead of cutting at a hard edge. */}
                <div aria-hidden="true" data-testid="info-scroll-fade" className="pointer-events-none sticky top-0 z-[1] -mb-5 h-5 bg-gradient-to-b from-[var(--paper)] to-transparent max-sm:hidden" />
                <InfoCard item={item} floating onNavigate={close} {...(hasHistory ? { onShowVersions: () => setHistoryOpen(true) } : {})} />
              </aside>
            ) : null}
          </div>
          {hasHistory && historyOpen ? <VersionScrubber key={item.id} item={item} onShow={replaceCurrent} /> : null}
          <BurstBar item={item} />
          <Filmstrip items={items} index={index} onPick={goTo} detail={detail} partial={partial} />
        </>
      )}
    </div>,
    document.body,
  );
}
