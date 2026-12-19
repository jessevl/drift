/**
 * @file usePhotoPlace.ts
 * @description The place of one photo or video in the viewer's language (`GET /api/media/place`; meta.place holds only ids), fetched once per photo and position and shared by every reader.
 * Used by: InfoPhoto (the Info panel), MemoryStory (the story's caption).
 */
import { useEffect, useState } from 'react';
import { fetchPhotoPlace, type PhotoPlace } from '@/api/placesApi';
import { isMedia } from '@/app/shell/panels/infoFacts';
import type { Item } from '@/items/types';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const places = new Map<string, Promise<PhotoPlace | null>>();

/** The photo's place, fetched once per photo and position (`updated` moves when a place is set by hand). Null while unknown or when it has none. */
export function usePhotoPlace(item: Pick<Item, 'id' | 'updated' | 'type' | 'mime'> | undefined): PhotoPlace | null {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const id = item?.id;
  const key = item ? `${workspace ?? ''}:${item.id}:${item.updated}` : '';
  const wanted = Boolean(workspace) && item !== undefined && isMedia(item);
  const [loaded, setLoaded] = useState<{ key: string; place: PhotoPlace | null } | null>(null);
  useEffect(() => {
    if (!wanted || !workspace || !id) return;
    let live = true;
    let pending = places.get(key);
    if (!pending) {
      pending = fetchPhotoPlace(workspace, id);
      places.set(key, pending);
      pending.catch(() => places.delete(key));
    }
    pending.then(
      (place) => live && setLoaded({ key, place }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [key, wanted, workspace, id]);
  return wanted && loaded?.key === key ? loaded.place : null;
}
