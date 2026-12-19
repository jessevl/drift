/**
 * @file albumRows.tsx
 * @description The rows of the Photos pane's "Recent albums" section: the three most recently changed albums, each with its cover photo (the glyph until it loads) and the number of photos it holds (every album is on the Albums page, which the pane's Albums row opens). A row takes dropped photos and videos, which are added to the album as references (nothing moves). Hovering or pressing a row warms the album (its code and first photos).
 * Used by: the Photos pane.
 */
import type { AlbumCount } from '@/api/albumsApi';
import { albumName } from '@/items/albums/albumFacts';
import { warmAlbum } from '@/items/albums/albumWarm';
import { itemHref } from '@/items/hrefs';
import { AlbumRowIcon } from './AlbumRowIcon';
import type { Item } from '@/items/types';
import type { TreeRowData } from '../tree/treeKeys';

/** The pane lists this many albums; the rest are on the Albums page. */
export const PANE_ALBUM_LIMIT = 3;

export function albumRows(byId: Readonly<Record<string, Item>>, pathname: string, counts: Readonly<Record<string, AlbumCount>> = {}): TreeRowData[] {
  return Object.values(byId)
    .filter((item) => item.type === 'album' && !item.deleted)
    .sort((a, b) => b.updated.localeCompare(a.updated) || albumName(a).localeCompare(albumName(b), undefined, { sensitivity: 'base' }))
    .slice(0, PANE_ALBUM_LIMIT)
    .map((album) => {
      const count = counts[album.id];
      return {
        key: `album-${album.id}`,
        depth: 0,
        label: albumName(album),
        href: itemHref(album.id),
        icon: <AlbumRowIcon album={album} cover={count?.cover} />,
        current: pathname === itemHref(album.id),
        item: album,
        albumDrop: album,
        // Hover or press fetches the album's code and first photos, so the open does not wait for them.
        onWarm: () => warmAlbum(album.id),
        // A count past the server's cap reads "1,000+".
        ...(count ? { count: count.count, ...(count.capped ? { countLabel: `${count.count.toLocaleString()}+` } : {}) } : {}),
      };
    });
}
