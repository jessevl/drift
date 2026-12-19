/**
 * @file PhotosPane.tsx
 * @description The Photos pane: Timeline (with how many photos and videos it holds), Favorites, Albums (with how many), People (with how many named people, while People is on), Places (the map, no number), Videos and Memories (each with how many it holds), then the three most recent albums with their photo counts and a "New" action beside the kicker, which opens the New album dialog. The Albums row opens all of them. The heading's "+" (PaneHeadings) uploads photos.
 *
 * An album row takes dropped photos (they are added as references); the album page's code loads a second after the pane shows album rows, and hovering a row fetches its first photos.
 * Used by: the app shell.
 */
import { useEffect, useMemo } from 'react';
import { Plus } from '@/items/icons/lucide';
import { useLocation, useSearch } from '@tanstack/react-router';
import { useNewAlbumStore } from '@/stores/newAlbumStore';
import { parsePhotosSearch } from '@/lib/photosZoom';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { Tree } from '../tree/Tree';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { selectPeopleOn, useFacesStore } from '@/stores/facesStore';
import { albumRows } from './albumRows';
import { warmAlbumView } from '@/items/albums/albumWarm';
import { photosLibraryRows } from './photosRows';
import { EmptyNote, LinkList, PaneFrame, PaneSection } from './PaneParts';
import { usePhotosContextStore } from '@/stores/photosContextStore';
import { usePhotosCounts } from './usePhotosCounts';

export function PhotosPane() {
  const { pathname } = useLocation();
  const search = parsePhotosSearch(useSearch({ strict: false }) as Record<string, unknown>);
  const byId = useItemsStore((s) => selectSnapshot(s).byId);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const albumIds = useMemo(() => Object.values(byId).filter((item) => item.type === 'album' && !item.deleted).map((item) => item.id).sort().join(','), [byId]);
  const changes = usePhotosContextStore((s) => s.countsRevision);
  const counts = usePhotosCounts(workspace, `${pathname}|${search.filter ?? 'all'}|${albumIds}|${changes}`);
  const albums = useMemo(() => albumRows(byId, pathname, counts.albums), [byId, pathname, counts.albums]);

  const peopleOn = useFacesStore((s) => selectPeopleOn(s, workspace));
  const namedPeople = useFacesStore((s) => (s.workspace === workspace ? s.namedCount : null));
  useEffect(() => {
    if (workspace) useFacesStore.getState().ensure(workspace);
  }, [workspace]);

  // The album page is a lazy chunk: with album rows on screen it loads once the pane's own page has painted, so the first open renders at once.
  const hasAlbums = albums.length > 0;
  useEffect(() => {
    if (!hasAlbums) return;
    const timer = setTimeout(warmAlbumView, 1000);
    return () => clearTimeout(timer);
  }, [hasAlbums]);

  const albumTotal = useMemo(() => Object.values(byId).filter((item) => item.type === 'album' && !item.deleted).length, [byId]);
  const newAlbum = () => useNewAlbumStore.getState().show('album');

  return (
    <PaneFrame>
      <LinkList label="Photo views" rows={photosLibraryRows(pathname, search.filter ?? 'all', { ...counts, albums: albumTotal, ...(namedPeople === null ? {} : { people: namedPeople }) }, peopleOn)} />
      <PaneSection
        title="Recent albums"
        action={
          <button
            type="button"
            onClick={newAlbum}
            className="flex h-6 items-center gap-1 rounded-full px-2 text-xs font-semibold text-[var(--coral-ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          >
            <Plus className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
            New
          </button>
        }
      >
        {albums.length > 0 ? <Tree label="Recent albums" rows={albums} /> : <EmptyNote kind="albums">No albums yet.</EmptyNote>}
      </PaneSection>
    </PaneFrame>
  );
}
