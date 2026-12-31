/**
 * @file kindColors.ts
 * @description The color of each storage kind, taken from the glyph hues the item icons already use (the kit's KIND_ART, native items from the type registry), so the meter's segments match the icons in the drive. A segment is a Frameer SegmentBar part, which takes a plain CSS color.
 * Used by: StorageMeter, StorageSettings.
 */
import { KIND_ART, type KindKey } from '@frameer/icons/kinds';
import { ITEM_TYPE_SPECS } from '@/generated/itemTypes';

const KIND_FAMILIES: Record<string, KindKey> = {
  images: 'image',
  video: 'video',
  audio: 'audio',
  documents: 'document',
  archives: 'archive',
  other: 'other',
};

/** The color of a storage kind. Pages, tasks and whiteboards share the whiteboard's purple; the trash and what is being cleared are a quiet ink, since they only wait to go; any kind the server adds later is grey. */
export function kindColor(kind: string): string {
  const family = KIND_FAMILIES[kind];
  if (family) return KIND_ART[family].hue;
  if (kind === 'native') return ITEM_TYPE_SPECS.whiteboard.glyph.color;
  if (kind === 'pageHistory') return ITEM_TYPE_SPECS.page.glyph.color;
  if (kind === 'trash' || kind === 'clearing') return 'var(--ink-3)';
  return ITEM_TYPE_SPECS.file.glyph.color;
}
