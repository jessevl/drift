/**
 * @file usePhotosCounts.ts
 * @description The numbers on the Photos pane's rows: how many photos and videos the timeline holds, how many favorites and videos, how many memories, how many duplicate groups wait (a cached figure; asked again a few seconds later while the server's first count runs), and how many photos each album holds. Loaded when the pane shows and again when the route or the set of albums changes (a favorite added in the timeline shows after the next navigation), never one request per row: three media summaries and one album counts call.
 * A heart pressed on a photo or video moves the Favorites figure at once (and back if the write fails), without asking the server.
 * Used by: PhotosPane.
 */
import { useEffect, useState } from 'react';
import { fetchAlbumCounts, type AlbumCount } from '@/api/albumsApi';
import { fetchDuplicateCount } from '@/api/browseApi';
import { fetchMediaSummary } from '@/api/mediaApi';
import { useDuplicateCountStore } from '@/stores/duplicateCountStore';
import { usePhotoFavoritesStore } from '@/stores/photoFavoritesStore';
import { useMemories } from '@/features/drive/photos/useMemories';

export interface PhotosCounts {
  favorites?: number;
  videos?: number;
  timeline?: number;
  memories?: number;
  duplicates?: number;
  albums: Readonly<Record<string, AlbumCount>>;
}

const NO_ALBUMS: Readonly<Record<string, AlbumCount>> = {};

/** `refreshKey` changes whenever the counts may have: the route, the albums in the tree. */
export function usePhotosCounts(workspace: string | null, refreshKey: string): PhotosCounts {
  const [loaded, setLoaded] = useState<Omit<PhotosCounts, 'memories'>>({ albums: NO_ALBUMS });
  const memories = useMemories(workspace, true);
  const counted = useDuplicateCountStore((s) => s.groups);

  useEffect(() => {
    if (!workspace) return;
    let cancelled = false;
    // Each count arrives on its own, so one failing call leaves the others on screen.
    const keep = (patch: Partial<Omit<PhotosCounts, 'memories'>>) => {
      if (!cancelled) setLoaded((previous) => ({ ...previous, ...patch }));
    };
    fetchMediaSummary(workspace, { filter: 'favorites' }).then((s) => keep({ favorites: s.total }), () => undefined);
    fetchMediaSummary(workspace, { filter: 'videos' }).then((s) => keep({ videos: s.total }), () => undefined);
    fetchMediaSummary(workspace, { filter: 'all' }).then((s) => keep({ timeline: s.total }), () => undefined);
    fetchAlbumCounts(workspace).then((albums) => keep({ albums }), () => undefined);
    // The server answers null until its first background count has finished: ask again a few times, a few seconds apart.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const askDuplicates = (attempt: number) => {
      fetchDuplicateCount(workspace).then(
        (c) => {
          if (c.groups !== null) keep({ duplicates: c.groups });
          else if (attempt < 4 && !cancelled) timer = setTimeout(() => askDuplicates(attempt + 1), 3000);
        },
        () => undefined,
      );
    };
    askDuplicates(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [workspace, refreshKey]);

  useEffect(
    () =>
      usePhotoFavoritesStore.subscribe((state, previous) => {
        if (state.seq === previous.seq) return;
        setLoaded((c) => (c.favorites === undefined ? c : { ...c, favorites: Math.max(0, c.favorites + state.shift) }));
      }),
    [],
  );

  return { ...loaded, ...(counted !== null ? { duplicates: counted } : {}), memories: memories.length };
}
