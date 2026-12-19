/**
 * @file AlbumRowIcon.tsx
 * @description The mark of a "Recent albums" row in the Photos pane: the album's cover photo as a small tile, like the Albums page, and the album's glyph until the cover loads or where it has none.
 * Used by: albumRows.
 */
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';

function CoverTile({ cover, album }: { cover: Item; album: Item }) {
  const url = useThumbUrl(cover, 's');
  if (!url) return <ItemGlyph item={album} size="sm" />;
  return <img src={url} alt="" draggable={false} className="h-5 w-5 flex-none rounded-[6px] object-cover" />;
}

/** The row's mark: the album's cover photo as a small tile, like the Albums page, until it loads or where the album has none the glyph. */
export function AlbumRowIcon({ album, cover }: { album: Item; cover: Item | null | undefined }) {
  return cover ? <CoverTile cover={cover} album={album} /> : <ItemGlyph item={album} size="sm" />;
}
