/**
 * @file LinkedMark.tsx
 * @description The mark of a linked folder: Drift's folder glyph with a small link badge in its corner, so a folder of the server's disk never reads as a folder of the Drive. Linked folders are not items, so they have no glass icon of their own.
 * Used by: the Drive root's strip and the linked-folder view.
 */
import { ItemGlyph, type GlyphSize } from '@/items/ItemGlyph';
import { Link2 } from '@/items/icons/lucide';

export function LinkedMark({ size = 'md' }: { size?: GlyphSize }) {
  return (
    <span aria-hidden="true" data-testid="linked-mark" className="relative inline-flex flex-shrink-0">
      <ItemGlyph item={{ type: 'folder', name: '' }} size={size} />
      <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[var(--line-2)] bg-[var(--paper)] text-[var(--ink-2)]">
        <Link2 className="h-2.5 w-2.5" strokeWidth={2} aria-hidden="true" />
      </span>
    </span>
  );
}
