/**
 * @file tools.ts
 * @description The editor's sliders as data: label, range, step, how the value reads, and where it lives in the recipe. The desktop panel and the phone's one-slider-at-a-time layout draw from the same lists, so both offer the same tools in the same order.
 * Used by: the adjustment panel, the phone editor.
 */
import type { LucideIcon } from '@/items/icons/lucide';
import { BANDS, type Band, type Recipe } from './engine/recipe';
import { sliderInfo } from './sliderInfo';

export interface SliderDef {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  get: (r: Recipe) => number;
  set: (r: Recipe, v: number) => Recipe;
  /** How the value reads next to the slider. */
  format?: (v: number) => string;
  /** The icon in front of the label, and the one line under it saying what the slider does. */
  icon?: LucideIcon;
  hint?: string;
  /** The value at rest, where Reset and a double-click put it (0 unless said). */
  rest?: number;
}

/** A signed value as the design writes it: "+8", "−56", "0". */
export function signed(v: number, digits = 0): string {
  const text = Math.abs(v).toFixed(digits);
  if (Number(text) === 0) return digits ? (0).toFixed(digits) : '0';
  return `${v > 0 ? '+' : '−'}${text}`;
}

type Group = 'light' | 'color' | 'effects';

function slider<G extends Group>(group: G, key: keyof Recipe[G] & string, label: string, min = -100, max = 100, step = 1, format?: (v: number) => string, rest?: number): SliderDef {
  return {
    ...(rest === undefined ? {} : { rest }),
    id: `${group}-${key}`,
    label,
    min,
    max,
    step,
    get: (r) => r[group][key] as number,
    set: (r, v) => ({ ...r, [group]: { ...r[group], [key]: v } }),
    format,
    ...sliderInfo(key),
  };
}

export const LIGHT: SliderDef[] = [
  slider('light', 'exposure', 'Exposure', -5, 5, 0.05, (v) => signed(v, 2)),
  slider('light', 'contrast', 'Contrast'),
  slider('light', 'highlights', 'Highlights'),
  slider('light', 'shadows', 'Shadows'),
  slider('light', 'whites', 'Whites'),
  slider('light', 'blacks', 'Blacks'),
];

export const WHITE_BALANCE: SliderDef[] = [slider('color', 'temp', 'Temperature'), slider('color', 'tint', 'Tint')];

export const COLOR: SliderDef[] = [slider('color', 'vibrance', 'Vibrance'), slider('color', 'saturation', 'Saturation')];

export const EFFECTS: SliderDef[] = [
  slider('effects', 'clarity', 'Clarity'),
  slider('effects', 'texture', 'Texture'),
  slider('effects', 'dehaze', 'Dehaze'),
  slider('effects', 'vignette', 'Vignette'),
  slider('effects', 'sharpen', 'Sharpening', 0, 100),
];

/** Film grain as Lightroom has it: amount, size (25 by default) and roughness (50 by default), and its colour. */
export const GRAIN: SliderDef[] = [
  slider('effects', 'grain', 'Amount', 0, 100),
  slider('effects', 'grainSize', 'Size', 0, 100, 1, undefined, 25),
  slider('effects', 'grainRoughness', 'Roughness', 0, 100, 1, undefined, 50),
  slider('effects', 'grainColor', 'Color', 0, 100),
];

/** Halation: the red glow film without an anti-halation layer shows around lights brighter than its white. */
export const HALATION: SliderDef[] = [
  slider('effects', 'halation', 'Amount', 0, 100),
  slider('effects', 'halationRadius', 'Radius', 0, 100, 1, undefined, 50),
  slider('effects', 'halationThreshold', 'Threshold', 0, 100, 1, undefined, 60),
  slider('effects', 'halationColor', 'Color', 0, 100, 1, undefined, 30),
];

/** Bloom: the soft glow and lower micro-contrast of a diffusion filter. */
export const BLOOM: SliderDef[] = [
  slider('effects', 'bloom', 'Amount', 0, 100),
  slider('effects', 'bloomRadius', 'Radius', 0, 100, 1, undefined, 50),
  slider('effects', 'bloomWarmth', 'Warmth'),
];

export const CURVE_REGIONS: SliderDef[] = (['highlights', 'lights', 'darks', 'shadows'] as const).map((key) => ({
  id: `curve-${key}`,
  label: key[0]?.toUpperCase() + key.slice(1),
  min: -100,
  max: 100,
  step: 1,
  get: (r: Recipe) => r.curve[key],
  set: (r: Recipe, v: number) => ({ ...r, curve: { ...r.curve, [key]: v } }),
  ...sliderInfo(`curve-${key}`),
}));

export const BAND_LABELS: Record<Band, string> = { red: 'Red', orange: 'Orange', yellow: 'Yellow', green: 'Green', aqua: 'Aqua', blue: 'Blue', purple: 'Purple', magenta: 'Magenta' };

/** The mixer's three sliders for one band. */
export function mixerSliders(band: Band): SliderDef[] {
  return (['h', 's', 'l'] as const).map((key) => ({
    id: `mixer-${band}-${key}`,
    label: { h: 'Hue', s: 'Saturation', l: 'Luminance' }[key],
    min: -100,
    max: 100,
    step: 1,
    get: (r: Recipe) => r.mixer[band][key],
    set: (r: Recipe, v: number) => ({ ...r, mixer: { ...r.mixer, [band]: { ...r.mixer[band], [key]: v } } }),
    ...sliderInfo({ h: 'hue', s: 'band-saturation', l: 'luminance' }[key]),
  }));
}

/** The B&W mixer: one slider per band. */
export const BW_MIXER: SliderDef[] = BANDS.map((band) => ({
  id: `bw-${band}`,
  label: BAND_LABELS[band],
  min: -100,
  max: 100,
  step: 1,
  get: (r: Recipe) => r.bw[band],
  set: (r: Recipe, v: number) => ({ ...r, bw: { ...r.bw, [band]: v } }),
  ...sliderInfo('bw'),
}));

export type Wheel = 'shadows' | 'midtones' | 'highlights' | 'global';
export const WHEELS: Wheel[] = ['shadows', 'midtones', 'highlights', 'global'];

/** A grading wheel as three sliders: its hue, its strength and its luminance. */
export function gradingSliders(wheel: Wheel): SliderDef[] {
  const set = (key: 'h' | 'c' | 'l') => (r: Recipe, v: number) => ({ ...r, grading: { ...r.grading, [wheel]: { ...r.grading[wheel], [key]: v } } });
  return [
    { id: `grading-${wheel}-h`, label: 'Hue', min: 0, max: 360, step: 1, get: (r) => r.grading[wheel].h, set: set('h'), format: (v) => `${Math.round(v)}°`, ...sliderInfo('grading-hue') },
    { id: `grading-${wheel}-c`, label: 'Strength', min: 0, max: 100, step: 1, get: (r) => r.grading[wheel].c, set: set('c'), ...sliderInfo('strength') },
    { id: `grading-${wheel}-l`, label: 'Luminance', min: -100, max: 100, step: 1, get: (r) => r.grading[wheel].l, set: set('l'), ...sliderInfo('grading-luminance') },
  ];
}

export const GRADING_BLENDING: SliderDef = {
  id: 'grading-blending',
  label: 'Blending',
  min: 0,
  max: 100,
  step: 1,
  rest: 50,
  get: (r) => r.grading.blending,
  set: (r, v) => ({ ...r, grading: { ...r.grading, blending: v } }),
  ...sliderInfo('blending'),
};

export const GRADING_BALANCE: SliderDef = {
  id: 'grading-balance',
  label: 'Balance',
  min: -100,
  max: 100,
  step: 1,
  get: (r) => r.grading.balance,
  set: (r, v) => ({ ...r, grading: { ...r.grading, balance: v } }),
  ...sliderInfo('balance'),
};

export const STRAIGHTEN: SliderDef = {
  id: 'geometry-angle',
  label: 'Straighten',
  min: -45,
  max: 45,
  step: 0.1,
  get: (r) => r.geometry.angle,
  set: (r, v) => ({ ...r, geometry: { ...r.geometry, angle: v } }),
  format: (v) => `${signed(v, 1)}°`,
  ...sliderInfo('straighten'),
};

/** Whether any slider of a list moved from rest, for the section hints ("Reset" or nothing). */
export function changed(defs: SliderDef[], r: Recipe): boolean {
  return defs.some((d) => d.get(r) !== (d.rest ?? 0));
}

export function resetAll(defs: SliderDef[], r: Recipe): Recipe {
  return defs.reduce((acc, d) => d.set(acc, d.rest ?? 0), r);
}

/** Whether the grading holds any change (a wheel, the balance or the blending). */
export function graded(r: Recipe): boolean {
  return changed([...WHEELS.flatMap(gradingSliders).filter((d) => !d.id.endsWith('-h')), GRADING_BALANCE, GRADING_BLENDING], r);
}

/** Whether the B&W mixer moved. */
export function bwMixed(r: Recipe): boolean {
  return changed(BW_MIXER, r);
}

/** The bands the mixer changed, for its closed hint ("Orange edited"). */
export function editedBands(r: Recipe): Band[] {
  return BANDS.filter((b) => r.mixer[b].h !== 0 || r.mixer[b].s !== 0 || r.mixer[b].l !== 0);
}
