/**
 * @file TilePictures.tsx
 * @description The live pictures of Home's "Jump back in" tiles that no type module supplies: a page-like excerpt (the opening lines on a white sheet) and a folder's photo mosaic (up to five thumbnails of what is inside, loaded when the tile is shown).
 *
 * Used by: JumpBackIn.
 */
import { useEffect, useState } from 'react';
import { fetchChildren } from '@/api/itemsApi';
import { Thumb } from '@/items/children/Thumb';
import { hasThumb } from '@/items/children/thumbSizes';
import { ItemGlyph } from '@/items/ItemGlyph';
import { baseName } from '@/items/registry';
import type { Item } from '@/items/types';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const MOSAIC_TILES = 5;

/** The opening lines of a document on a small sheet, titled with its name. */
export function ExcerptPicture({ item }: { item: Item }) {
  return (
    <div className="flex h-full w-full flex-col gap-1.5 overflow-hidden bg-[var(--paper-2)] p-3.5" data-testid="tile-excerpt">
      <span className="truncate text-xs font-bold text-[var(--ink)]">{baseName(item)}</span>
      <p className="line-clamp-5 text-[10px] leading-[13px] text-[var(--ink-2)]">{item.excerpt}</p>
    </div>
  );
}

/** Up to five thumbnails of the folder's contents in a grid (the first spans two rows); the glyph when it holds no pictures. */
export function FolderMosaic({ folder }: { folder: Item }) {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [tiles, setTiles] = useState<Item[] | null>(null);

  useEffect(() => {
    if (!workspace) return;
    let live = true;
    fetchChildren(folder.id, workspace, { types: ['file'], limit: 24, sort: 'updated', dir: 'desc' }).then(
      (page) => live && setTiles(page.items.filter(hasThumb).slice(0, MOSAIC_TILES)),
      () => live && setTiles([]),
    );
    return () => {
      live = false;
    };
  }, [folder.id, workspace]);

  if (!tiles || tiles.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[var(--paper-2)]">
        <ItemGlyph item={folder} size="lg" />
      </div>
    );
  }
  return (
    <div className="grid h-full w-full grid-cols-3 grid-rows-2 gap-0.5" data-testid="tile-mosaic">
      {tiles.map((tile, index) => (
        <div key={tile.id} className={`relative overflow-hidden bg-[var(--paper-3)] ${index === 0 ? 'row-span-2' : ''}`}>
          <Thumb item={tile} size="s" />
        </div>
      ))}
    </div>
  );
}
