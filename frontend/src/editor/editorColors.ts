/**
 * @file editorColors.ts
 * @description The colors of the page editor, on the ten named hues (Frameer's lib/hues.ts): table row, column and cell tints are stored as hue names. A tint is the hue's fill with its ink for text, both token references, so one value follows the light and dark themes. Older stored values (the former Title Case names such as "Yellow", or css colors) read as the nearest hue.
 * Used by: the table plugin (cell, row and column backgrounds), PalettePicker.
 */
import { hueVar, toHue } from '@frameer/lib/hues';

/** A column's tint runs at this strength under body cells, so a tinted row still wins where the two cross. */
export const COLUMN_TINT = '55%';

/**
 * Resolves a stored color to a background and a text color; null when it names no hue.
 * `column` softens the background to the column strength.
 */
export function resolveColor(color: string | null | undefined, column = false): { bg: string; text: string } | null {
  const hue = toHue(color);
  if (!hue) return null;
  const fill = hueVar(hue, 'fill');
  return { bg: column ? `color-mix(in srgb, ${fill} ${COLUMN_TINT}, transparent)` : fill, text: hueVar(hue, 'ink') };
}
