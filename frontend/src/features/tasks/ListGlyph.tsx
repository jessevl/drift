/**
 * @file ListGlyph.tsx
 * @description The small glass glyph of a task's list at the end of a row's details line, drawn from one shared copy per look (the list's type, color and icon; see `glyphCopies`). All tasks drew a full glass glyph in every row, two thirds of a row's elements.
 * Used by: TaskMeta.
 */
import { isLucideName } from '@frameer/lib/lucideCatalogue';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { Copied } from './ui/glyphCopies';

export function ListGlyph({ list }: { list: Item }) {
  return (
    <Copied
      look={`list|${list.type}|${list.color ?? ''}|${list.icon ?? ''}|${list.index ?? ''}`}
      // A named custom icon waits for its catalogue, which may take a while: those rows draw their own until it is kept.
      placeholder={list.icon && isLucideName(list.icon) ? undefined : <span aria-hidden="true" className="inline-block h-5 w-5 flex-shrink-0" />}
      pick={(host) => {
        const around = host.querySelector<HTMLElement>('[data-glyph]');
        const svg = around?.querySelector('svg');
        if (!around || !svg) return null;
        // A named custom icon arrives with its catalogue: copy the glyph once its mark is drawn.
        if (list.icon && isLucideName(list.icon) && !svg.querySelector('svg')) return null;
        return { around, svg };
      }}
      copy={(known) => (
        <span aria-hidden="true" data-glyph-copy="" className={known.className} style={known.style}>
          <svg width={20} height={20}>
            <use href={`#${known.id}`} />
          </svg>
        </span>
      )}
    >
      <ItemGlyph item={list} size="sm" />
    </Copied>
  );
}
