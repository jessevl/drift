/**
 * @file PlainItemGlyph.tsx
 * @description The drawing of an item's glass icon without any store: ItemGlyph (the app) looks up a page folder's index page and hands it in; the public share page uses this directly, so it does not load the items store and, through it, the sync engine, PocketBase and IndexedDB code. Sizes, colors and the custom icon rules are described on ItemGlyph.
 * Based on planneer@a73f6b2:frontend/src/components/common/ItemIcon.tsx
 *
 * Used by: ItemGlyph, the public share page (src/share).
 */
import type { CSSProperties } from 'react';
import { ITEM_TYPE_SPECS, type ItemType } from '@/generated/itemTypes';
import { glyphKindOf } from './glyphKinds';
import { GlassIcon } from '@frameer/icons/GlassIcon';
import { strokeOf } from '@frameer/lib/hues';

export type GlyphSize = 'sm' | 'md' | 'lg' | 'round';

/** Pixel size of the box; the icon fills it, since there is no tile around it. */
const SIZES: Record<GlyphSize, number> = { sm: 20, md: 28, lg: 44, round: 34 };

/** What a glyph needs to know about its item. */
export interface GlyphSubject {
  type: ItemType;
  name?: string;
  mime?: string;
  /** An emoji, or the name of a Lucide icon (`Rocket`). */
  icon?: string;
  /** A custom icon color. */
  color?: string;
  /** Set on a page folder: the id of its index page. */
  index?: string;
}

/**
 * A styleable item's own color and icon show on its card everywhere. `indexPage` is a page folder's index page (the caller looks it up), whose icon and color the folder wears.
 */
export function PlainItemGlyph({ item, size = 'md', indexPage }: { item: GlyphSubject; size?: GlyphSize | number; indexPage?: { icon?: string; color?: string } }) {
  const box = typeof size === 'number' ? size : SIZES[size];
  const name = item.name ?? '';
  const mime = item.mime ?? '';
  const kind = glyphKindOf({ type: item.type, name, mime });
  const isPageFolder = item.type === 'folder' && Boolean(item.index);
  // A page folder's icon and color are its index page's: the page is where they are set.
  const icon = (isPageFolder ? indexPage?.icon : item.icon) ?? '';
  // A stored color is a hue name; older values (hex) read as the nearest hue.
  const color = strokeOf(isPageFolder ? indexPage?.color : item.color) ?? '';
  // A page folder wears the page's color.
  const visual = isPageFolder ? 'page' : item.type;
  const spec = ITEM_TYPE_SPECS[visual].glyph;
  // Only types that can be styled show a custom color (an uploaded file keeps its family color, whatever old data says).
  const styleable = ITEM_TYPE_SPECS[item.type].styleable;
  // Folders and native items take their colors from the registry; the families of plain files from glyphs.css.
  const fromRegistry = isPageFolder || kind === item.type;

  const style = {
    width: box,
    height: box,
    ...(fromRegistry ? { '--glyph-fg': spec.color } : {}),
    ...(styleable && color ? { '--glyph-fg': color } : {}),
  } as CSSProperties;

  return (
    <span aria-hidden="true" data-glyph={isPageFolder ? 'page-folder' : kind} style={style} className={`item-glyph ${fromRegistry ? '' : `glyph-${kind}`} relative flex flex-shrink-0 items-center justify-center`}>
      <GlassIcon kind={isPageFolder ? 'folder' : kind} size={box} layout={isPageFolder ? 'papers' : null} custom={styleable ? icon : ''} />
    </span>
  );
}
