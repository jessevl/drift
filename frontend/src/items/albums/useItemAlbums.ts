/**
 * @file useItemAlbums.ts
 * @description The albums a photo or video belongs to, for the "In albums" row of the details panel and Quick Look's floating info panel. One request per photo, repeated when photos were added to or removed from an album.
 * Used by: InfoPanel.
 */
import { useEffect, useState } from 'react';
import { fetchAlbumsForItem } from '@/api/albumsApi';
import { isAlbumMedia } from '@/items/registry';
import type { Item } from '@/items/types';
import { useAlbumMembershipStore } from '@/stores/albumMembershipStore';

/** The item's albums, or null while loading and for an item an album cannot hold. */
export function useItemAlbums(item: Pick<Item, 'id' | 'type' | 'mime'>): Item[] | null {
  const revision = useAlbumMembershipStore((s) => s.revision);
  const eligible = isAlbumMedia(item);
  const key = `${item.id}:${revision}`;
  const [loaded, setLoaded] = useState<{ key: string; albums: Item[] } | null>(null);

  useEffect(() => {
    if (!eligible) return;
    let current = true;
    fetchAlbumsForItem(item.id)
      .then((albums) => current && setLoaded({ key, albums }))
      .catch(() => current && setLoaded({ key, albums: [] }));
    return () => {
      current = false;
    };
  }, [eligible, item.id, key]);

  return eligible && loaded?.key === key ? loaded.albums : null;
}
