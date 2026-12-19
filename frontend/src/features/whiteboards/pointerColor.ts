/**
 * @file pointerColor.ts
 * @description A collaborator's cursor color on the canvas: the same hue as their avatar (one of the ten named hues, picked from the user id), as the concrete color Excalidraw needs (it cannot read CSS variables). Excalidraw draws the cursor and the name pill in `background` with white text, so the hue's stroke step is used, or its ink step when white text on the stroke would be hard to read. The people themselves come from the presence layer in `src/sync/presence`.
 *
 * Used by: useBoardPresence, its tests.
 */
import { HUES, contrastRatio } from '@frameer/lib/hues';
import { tagHue } from '@/items/tagColor';

const WHITE = '#ffffff';
/** The least contrast for the white name on the pill (bold text). */
const MIN_CONTRAST = 3;

/** A stable color per user, matching the avatar. `stroke` is the darker step, for outlines. */
export function colorOf(user: string): { background: string; stroke: string } {
  const hue = HUES.find((candidate) => candidate.name === tagHue(user)) ?? HUES[0];
  if (!hue) return { background: '#2b7bd0', stroke: '#1d4e8f' };
  const background = contrastRatio(hue.light.stroke, WHITE) >= MIN_CONTRAST ? hue.light.stroke : hue.light.ink;
  return { background, stroke: hue.light.ink };
}
