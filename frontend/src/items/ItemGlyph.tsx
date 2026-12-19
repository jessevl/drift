/**
 * @file ItemGlyph.tsx
 * @description The glass icon that marks an item in trees, rows, tiles, embeds, the side panel and Quick Look: a card of colored glass per kind (folders keep the folder shape, Drift's own types are rounded cards, uploaded files get a folded corner). Four sizes (sm 20, md 28, lg 44, and 34 for Quick Look's header); up to 32 px the simpler small drawing is used. A page folder is a folder with papers in it, in the index page's color; an item's own Lucide icon or emoji replaces the marks on its card, and its own color replaces the type's color.
 * Based on planneer@a73f6b2:frontend/src/components/common/ItemIcon.tsx
 *
 * Colors come from the type registry (folders and native items) and styles/glyphs.css (file families) as `--glyph-fg`; a custom color replaces it for styleable types. The drawing itself is in `items/icons`.
 * Used by: every view that shows an item.
 */
import { useItemsStore } from '@/stores/itemsStore';
import { PlainItemGlyph, type GlyphSize, type GlyphSubject } from './PlainItemGlyph';

export type { GlyphSize, GlyphSubject };

/**
 * A styleable item's own color and icon show on its card everywhere. A page folder wears its index page's icon and color, looked up in the items store.
 */
/** `size` is a named size, or a pixel size for a glyph that scales with its tile (Visual mode's 58%). */
export function ItemGlyph({ item, size = 'md' }: { item: GlyphSubject; size?: GlyphSize | number }) {
  const isPageFolder = item.type === 'folder' && Boolean(item.index);
  const indexPage = useItemsStore((s) => (isPageFolder && item.index ? s.byId[item.index] : undefined));
  return <PlainItemGlyph item={item} size={size} indexPage={indexPage} />;
}
