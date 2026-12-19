/**
 * @file tagColor.ts
 * @description Picks a tag's color from its name: a stable hash of the normalized name chooses one of the ten named hues (Frameer's lib/hues.ts). No stored colors, so the same tag looks the same on every device and in every view.
 * Used by: TagBadge, TagDot.
 */
import { HUE_NAMES, hueAt, hueChipStyle, type HueName } from '@frameer/lib/hues';

/** How many hues a tag can take. */
export const TAG_PALETTE_COUNT = HUE_NAMES.length;

/** Case, surrounding spaces and Unicode forms do not change a tag's color. */
export function normalizeTag(tag: string): string {
  return tag.normalize('NFKC').trim().toLowerCase();
}

/** The hue index (0 to 9, the order of HUE_NAMES) of a tag, from an FNV-1a hash of its normalized name. */
export function tagPalette(tag: string): number {
  let hash = 0x811c9dc5;
  for (const char of normalizeTag(tag)) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % TAG_PALETTE_COUNT;
}

/** The hue of a tag. */
export function tagHue(tag: string): HueName {
  return hueAt(tagPalette(tag));
}

/** The CSS variable references of a tag's background and text color. */
export function tagColors(tag: string): { background: string; color: string } {
  const style = hueChipStyle(tagHue(tag));
  return { background: String(style.background), color: String(style.color) };
}
