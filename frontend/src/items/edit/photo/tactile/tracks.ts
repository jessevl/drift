/**
 * @file tracks.ts
 * @description The tracks that preview what a control does, as CSS gradients: temperature blue to yellow, tint green to magenta, saturation and vibrance grey to colour, exposure and the tone sliders dark to light, a mixer band's hue between its neighbours, its saturation from grey and its luminance from dark, the grading hues and strengths, the B&W mixer's greys. These are photographic colours (the colours the slider moves the photo towards), drawn in OkLCh like the band swatches; the interface's own colours stay Frameer tokens. One table keyed by the slider's id, so a mask's temperature or a look's sliders read the same as the global ones.
 * Used by: the Slider (RangeRow), ScrubDial, the white balance, mixer and grading sections.
 */
import { BAND_CENTERS } from '../engine/pixel';
import { BANDS, type Band } from '../engine/recipe';

/** A colour of the photo at OkLCh lightness, chroma and hue. */
export const swatch = (l: number, c: number, h: number, alpha = 1): string => `oklch(${l} ${c} ${h}${alpha < 1 ? ` / ${alpha}` : ''})`;

const stops = (colors: string[]): string => `linear-gradient(to right, ${colors.join(', ')})`;

/** The hue of a band, in OkLCh degrees. */
export const bandHue = (band: Band): number => BAND_CENTERS[BANDS.indexOf(band)] ?? 0;

export const TEMP_TRACK = stops([swatch(0.62, 0.13, 250), swatch(0.78, 0.02, 230), swatch(0.84, 0.15, 90)]);
export const TINT_TRACK = stops([swatch(0.7, 0.16, 145), swatch(0.78, 0.02, 200), swatch(0.66, 0.2, 345)]);
const SATURATION_TRACK = stops([swatch(0.68, 0, 0), ...[25, 100, 145, 255, 340].map((h) => swatch(0.68, 0.17, h))]);
const VIBRANCE_TRACK = stops([swatch(0.68, 0.02, 60), swatch(0.7, 0.07, 145), swatch(0.68, 0.13, 255), swatch(0.66, 0.17, 25)]);
const TONE_TRACK = stops([swatch(0.18, 0, 0), swatch(0.95, 0, 0)]);

/** Every hue once round, for a hue control that can be any colour (grading). */
export const SPECTRUM_TRACK = stops(Array.from({ length: 13 }, (_, i) => swatch(0.7, 0.15, (i * 30) % 360)));

/** A band's hue slider: from the hue 30° before it to 30° after it (the mixer's ±100 is ±30°). */
export const hueTrack = (h: number): string => stops([swatch(0.7, 0.15, h - 30), swatch(0.7, 0.15, h), swatch(0.7, 0.15, h + 30)]);
/** A colour's strength: from grey to the full colour. */
export const strengthTrack = (h: number): string => stops([swatch(0.7, 0, h), swatch(0.7, 0.17, h)]);
/** A colour's lightness: from dark to light at its hue. */
export const lightnessTrack = (h: number): string => stops([swatch(0.3, 0.08, h), swatch(0.65, 0.15, h), swatch(0.92, 0.05, h)]);

/** The gradient previewing a slider by its id, or undefined for a plain track (amounts, sizes, detail). */
export function trackFor(id: string): string | undefined {
  const mixer = /^mixer-(\w+)-([hsl])$/.exec(id);
  if (mixer) {
    const h = bandHue((mixer[1] ?? 'red') as Band);
    return mixer[2] === 'h' ? hueTrack(h) : mixer[2] === 's' ? strengthTrack(h) : lightnessTrack(h);
  }
  const bw = /^bw-(\w+)$/.exec(id);
  if (bw) return lightnessTrack(bandHue((bw[1] ?? 'red') as Band));
  if (/^grading-\w+-h$/.test(id)) return SPECTRUM_TRACK;
  if (/^grading-\w+-l$/.test(id)) return TONE_TRACK;
  const key = id.split('-').pop() ?? id;
  switch (key) {
    case 'temp':
      return TEMP_TRACK;
    case 'tint':
      return TINT_TRACK;
    case 'saturation':
      return SATURATION_TRACK;
    case 'vibrance':
      return VIBRANCE_TRACK;
    case 'exposure':
    case 'highlights':
    case 'shadows':
    case 'whites':
    case 'blacks':
      return TONE_TRACK;
    default:
      return undefined;
  }
}
