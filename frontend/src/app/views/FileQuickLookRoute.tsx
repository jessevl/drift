/**
 * @file FileQuickLookRoute.tsx
 * @description `/i/<id>` for a file: the folder the file is in as the backdrop and Quick Look open on the file, stepping through the folder's items. Closing goes to the folder (a file opened from Photos has Photos behind it, steps through the timeline, and closing goes back to Photos at that photo; one opened from the map's cell sheet has the map behind and closing returns to the map at the same view); a deep link to a file whose folder is not loaded still works (the listing loads behind Quick Look, and only the file itself is stepped).
 * Used by: ItemView.
 */
import { useEffect, useRef } from 'react';
import { useRouter } from '@tanstack/react-router';
import { fetchMediaGroup } from '@/api/mediaGroupApi';
import { isBurst } from '@/items/live/liveFacts';
import { DriveStage } from '@/features/drive/DriveStage';
import { PhotosView } from '@/features/drive/photos/PhotosView';
import { MapRoute } from '@/features/drive/photos/map/MapRoute';
import { mapHref, type MapSearch } from '@/features/drive/photos/map/mapSearch';
import { closeTargetOf, itemHref } from '@/items/hrefs';
import { hasBlob } from '@/items/registry';
import type { Item } from '@/items/types';
import { useDriveStore } from '@/stores/driveStore';
import { photosHrefOfContext, usePhotosContextStore } from '@/stores/photosContextStore';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { completedRow } from '@/stores/selectors/listedItem';

/** How long the arrows or swipes rest before the address follows. */
const ADDRESS_SETTLE_MS = 300;

export function FileQuickLookRoute({ item }: { item: Item }) {
  const router = useRouter();
  const { id, parent } = item;
  // Opened from Photos: only while the timeline holds this file (it may be a stale origin otherwise).
  const fromPhotos = usePhotosContextStore((s) => (s.origin?.items.some((photo) => photo.id === id) ?? false) && !s.origin?.map);
  const fromMap = usePhotosContextStore((s) => (s.origin?.map !== undefined && s.origin.items.some((photo) => photo.id === id)));

  useEffect(() => {
    const photos = usePhotosContextStore.getState().origin?.items;
    const viaPhotos = photos?.some((photo) => photo.id === id) ?? false;
    const viaMap = viaPhotos ? usePhotosContextStore.getState().origin?.map : undefined;
    const siblings = viaPhotos && photos
      ? photos
      : useDriveStore
          .getState()
          .listing(parent)
          .rows.map((row) => row.item);
    const plain = siblings.some((sibling) => sibling.id === id) ? siblings : [item];
    const onClose = (lastId: string) => {
      if (viaMap) {
        // Back to the map as it was: the page takes the view and the open sheet from the store.
        usePhotosContextStore.getState().setMapRestore(viaMap);
        router.history.push(mapHref(viaMap.search as MapSearch));
      } else if (viaPhotos) {
        // A burst's frames are not on the timeline: closing returns to its cover.
        usePhotosContextStore.getState().focus(plain.some((p) => p.id === lastId) ? lastId : id);
        router.history.push(photosHrefOfContext());
      } else router.history.push(closeTargetOf({ parent }));
    };
    const quickLook = useQuickLookStore.getState();
    if (quickLook.open && quickLook.items[quickLook.index]?.id === id) {
      // Photos opens Quick Look in the click itself (the route's render takes a while); the route only says where closing goes.
      quickLook.setOnClose(onClose);
      // The page behind was swapped for the route's while Quick Look was already open, which can drop the focus to the body: Esc and the arrows must keep working.
      const refocus = () => {
        const dialog = document.querySelector<HTMLElement>('[data-testid="quicklook"]');
        if (dialog && !dialog.contains(document.activeElement)) dialog.focus();
      };
      refocus();
      const frame = requestAnimationFrame(refocus);
      return () => cancelAnimationFrame(frame);
    }
    const open = (list: readonly Item[]) => useQuickLookStore.getState().openFor(list, id, { onClose, partial: viaPhotos && usePhotosContextStore.getState().origin?.partial === true });
    // The route's row can be the drive pane's compact one, which has no media group: the timeline's copy knows the burst.
    const known = photos?.find((photo) => photo.id === id) ?? item;
    if (!isBurst(known)) {
      open(plain);
      return undefined;
    }
    // A burst opens on its own frames, so the filmstrip steps through them and the burst bar acts on the one shown.
    let live = true;
    fetchMediaGroup(id)
      .then((group) => live && open(group.members.length > 1 ? group.members : plain))
      .catch(() => live && open(plain));
    return () => {
      live = false;
    };
    // `item` changes with every sync of the file; Quick Look follows the id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, parent, router]);

  // Opened from a link, the file can be the drive pane's compact row (no thumbnails, no meta) until its full record
  // arrives a moment later (useItemById): Quick Look's copy takes the missing fields then, so its Info shows the photo.
  useEffect(() => {
    const quickLook = useQuickLookStore.getState();
    const shown = quickLook.items.find((candidate) => candidate.id === item.id);
    if (!shown || shown.thumbs !== null || item.thumbs === null) return;
    const completed = completedRow(shown, item);
    if (completed) quickLook.replaceCurrent(completed);
  }, [item]);

  // The address follows the file shown: stepping with the arrows or a swipe replaces `/i/<id>` (replace, so Back still closes Quick Look and a reload opens the photo you were on). It waits for the stepping to settle, because a new address renders the page behind again.
  const shownRoute = useRef(id);
  useEffect(() => {
    shownRoute.current = id;
  }, [id]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = useQuickLookStore.subscribe((state, previous) => {
      const item = state.items[state.index];
      // Only a file has an address of its own here (a page folder or page opens its own route).
      if (!state.open || !item || !hasBlob(item.type) || item.id === previous.items[previous.index]?.id) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const now = useQuickLookStore.getState();
        const current = now.items[now.index];
        if (now.open && current && hasBlob(current.type) && current.id !== shownRoute.current) {
          // The address only, past the router's patched `replaceState`: a route change remounts this route (which would reopen Quick Look on this one file) and renders the page behind again.
          History.prototype.replaceState.call(window.history, window.history.state, '', itemHref(current.id));
          shownRoute.current = current.id;
        }
      }, ADDRESS_SETTLE_MS);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, []);

  // The photo being viewed is where Photos scrolls to, behind Quick Look and after it.
  useEffect(() => {
    if (fromPhotos) usePhotosContextStore.getState().focus(id);
  }, [fromPhotos, id]);

  // Leaving the route by any other way (back, a link) takes Quick Look with it, without navigating again.
  // The Photos origin goes too, once the route is really gone (not for a development remount).
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      useQuickLookStore.setState({ onClose: null });
      useQuickLookStore.getState().close();
      setTimeout(() => {
        if (!mounted.current) usePhotosContextStore.getState().clearOrigin();
      }, 0);
    };
  }, []);

  if (fromMap) return <MapRoute backdrop />;
  return fromPhotos ? <PhotosView behindQuickLook /> : <DriveStage folderId={parent || undefined} />;
}
