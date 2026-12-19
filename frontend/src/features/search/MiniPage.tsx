/**
 * @file MiniPage.tsx
 * @description A page drawn small, for the palette's preview: a sheet with its cover (when it has an image), its glyph and title, and its first lines as paragraphs. The stored excerpt joins blocks with " / " (or a space); they are split back into lines, and an opening that repeats the title is dropped, so the title shows once.
 *
 * Used by: PalettePreview.
 */
import { useAssetUrl } from '@/editor/assets';
import { parseCover } from '@/items/cover';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { excerptLines } from './excerptLines';

export function MiniPage({ item }: { item: Item }) {
  const cover = parseCover(item.cover);
  const coverUrl = useAssetUrl(cover?.kind === 'image' ? cover.src : null);
  const lines = excerptLines(item.excerpt, item.name);
  return (
    <div data-testid="mini-page" className="flex h-full w-[84%] flex-col self-end overflow-hidden rounded-t-[10px] border border-b-0 border-[var(--line)] bg-[var(--paper)]">
      {coverUrl ? <img src={coverUrl} alt="" className="h-9 w-full flex-none object-cover" /> : null}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden px-3.5 pb-2 pt-3">
        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold leading-4 text-[var(--ink)]">
          <ItemGlyph item={item} size="sm" />
          <span className="min-w-0 truncate">
            <ItemName name={item.name} type={item.type} />
          </span>
        </span>
        {lines.map((line, index) => (
          <p key={index} className="line-clamp-2 text-[10.5px] leading-[14px] text-[var(--ink-2)]">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
