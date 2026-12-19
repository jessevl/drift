/**
 * @file params.ts
 * @description Turns a recipe into the numbers the passes use: the white balance matrix, the exposure factor, the look's flattened profile, the tone and colour strengths, the tone curve's lookup table, the grain, and the local edits (masks, heal spots) handed on as they are. The CPU reference and the WebGL passes both read these, so they never disagree on what a slider means.
 * Used by: pixel.ts and cpuRender.ts (CPU), gpuRender.ts (uniforms).
 */
import { SPACES, whiteBalanceMatrix, type Mat3, type PictureSpace, type SpaceMatrices } from './color';
import { buildCurveLut, isIdentityCurve } from './curve';
import { bloomOf, halationOf, type BloomParams, type HalationParams } from './glow';
import { legacyLookById, type LegacyLook } from './legacyLooks';
import type { HealSpot, Mask } from './local';
import { BANDS, type Recipe } from './recipe';

export interface LookParams {
  contrast: number;
  toeStart: number;
  toeRange: number;
  shoulderStart: number;
  shoulderRange: number;
  blackLift: number;
  bandH: number[];
  bandC: number[];
  bandL: number[];
  chromaScale: number;
  knee: number;
  range: number;
  /** OkLab offsets of the paper white, and of the shadow and highlight split tones. */
  warm: [number, number];
  splitShadows: [number, number];
  splitHighlights: [number, number];
  mono: [number, number, number] | null;
  halation: { amount: number; threshold: number; tint: [number, number, number] } | null;
}

export interface Params {
  wb: Mat3;
  exposure: number;
  look: LookParams | null;
  lookAmount: number;
  /** Tone strengths, −1 to 1. */
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  contrast: number;
  /** Tone curve, 4096 RGBA entries (R, G, B used) over the sRGB-encoded range; null when it changes nothing. */
  curve: Float32Array | null;
  vibrance: number;
  saturation: number;
  mixerH: number[];
  mixerS: number[];
  mixerL: number[];
  /** Black and white through the B&W mixer: each band's change in stops of luminance (at full colour), or null for colour. */
  mono: number[] | null;
  /** OkLab offsets of the grading wheels, the split point in OkLab L and the blending (0 to 2, 1 by default). */
  gradeShadows: [number, number];
  gradeMidtones: [number, number];
  gradeHighlights: [number, number];
  gradeGlobal: [number, number];
  gradePivot: number;
  gradeBlend: number;
  /** The wheels' luminance changes in OkLab L: shadows, midtones, highlights, global. */
  gradeLum: [number, number, number, number];
  clarity: number;
  texture: number;
  /** −1 (adds atmosphere) to 1. */
  dehaze: number;
  /** The recipe's masks and heal spots as they are (positions in fractions); the local passes size them to the source. */
  masks: Mask[];
  heal: HealSpot[];
  vignette: number;
  grainAmount: number;
  /** Grain cells across the long edge of the output, so grain looks the same at any size. */
  grainCells: number;
  /** 0 (even, soft grain) to 1 (irregular): the share of the finer noise octave. */
  grainRoughness: number;
  /** 0 (one grain for all channels) to GRAIN_COLOR_MAX: the share of each channel's own grain (colour film's dye clouds). */
  grainColor: number;
  /** The glows (glow.ts), null when off. */
  halation: HalationParams | null;
  bloom: BloomParams | null;
  sharpen: number;
  seed: number;
  /** The picture's space: how its pixels enter the working space and leave it (sRGB, or Display P3 for a P3 original). */
  space: SpaceMatrices;
}

/** A 32-bit seed from a string (the item id), so a photo's grain is the same on every render. FNV-1a. */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h >>> 0;
}

const ab = (h: number, c: number, unit: number): [number, number] => [Math.cos((h * Math.PI) / 180) * c * unit, Math.sin((h * Math.PI) / 180) * c * unit];

/**
 * The shoulder's roll-off range (stops) that puts the picture's white (1.0) on `white`: the shoulder maps x above its
 * start to start + R·(1 − e^(−(x − start)/R)), which grows with R, so R is found by bisection. A curve whose white
 * already lands low enough gets a range so long that the shoulder is a straight line.
 */
export function shoulderRange(contrast: number, start: number, white: number): number {
  const xw = Math.log2(1 / 0.18) * contrast;
  const target = Math.log2(white / 0.18);
  if (xw <= start || target >= xw) return 1000;
  if (target <= start) return 1e-3;
  const at = (R: number) => start + R * (1 - Math.exp(-(xw - start) / R));
  let lo = 1e-3;
  let hi = 1000;
  for (let i = 0; i < 80; i++) {
    const mid = Math.sqrt(lo * hi);
    if (at(mid) > target) hi = mid;
    else lo = mid;
  }
  return lo;
}

function lookParams(look: LegacyLook): LookParams {
  const { white, ...curve } = look.curve;
  return {
    ...curve,
    shoulderRange: shoulderRange(curve.contrast, curve.shoulderStart, white),
    bandH: look.bands.map((b) => b.h),
    bandC: look.bands.map((b) => b.c),
    bandL: look.bands.map((b) => b.l),
    chromaScale: look.chroma.scale,
    knee: look.chroma.knee,
    range: look.chroma.range,
    warm: [look.warmth.a / 100, look.warmth.b / 100],
    splitShadows: ab(look.split.shadows.h, look.split.shadows.c, 0.01),
    splitHighlights: ab(look.split.highlights.h, look.split.highlights.c, 0.01),
    mono: look.mono,
    halation: look.halation,
  };
}

/**
 * The grain slider's curve: Amount a (0 to 1) is a grain amplitude of a^GRAIN_CURVE, so 100 is the heaviest grain the
 * multiplicative grain can take without driving a pixel below black (a pushed ISO 3200 film, Lightroom's Amount 100)
 * and the lower half stays fine enough for subtle grain. Recipe format 4 and older had a straight line to 0.12, which
 * hardly showed; their Amount is converted on reading (recipe.ts), so they keep their look.
 */
export const GRAIN_CURVE = 1.25;
/** Grain cells across the long edge at Size 0, the finest grain (about a pixel and a quarter on a 24 MP photo). */
export const GRAIN_CELLS_FINE = 4800;
/** Grain cells across the long edge at Size 100: a coarse pushed ISO 3200 film, about 1 % of the long edge per 10 grains, never blotchy. */
export const GRAIN_CELLS_COARSE = 1000;
/** The Size slider's curve: most of its travel covers fine to medium grain, the coarse end comes last. */
export const GRAIN_SIZE_CURVE = 1.4;

/**
 * Grain cells across the long edge for a grain Size (0 to 100): from GRAIN_CELLS_FINE to GRAIN_CELLS_COARSE, evenly
 * in log scale over Size^GRAIN_CURVE, so Size 25 (the default) is fine 35 mm scan grain (about 3,800 cells, a pixel
 * and a half on a 24 MP photo) and 50 a medium one. Recipe format 5 and older doubled the grain every 25 from 1,600
 * cells at 25; their Size is converted on reading (recipe.ts).
 */
export function grainCellsOf(size: number): number {
  return GRAIN_CELLS_FINE * Math.pow(GRAIN_CELLS_COARSE / GRAIN_CELLS_FINE, Math.pow(size / 100, GRAIN_SIZE_CURVE));
}

/**
 * The Vivid profile: Lightroom's Adobe Vivid is described only as more saturated and contrasty than Adobe Color, and its
 * tables are not published, so Vivid here adds this much Contrast and multiplies chroma by this much.
 */
export const VIVID_CONTRAST = 0.1;
export const VIVID_CHROMA = 1.15;
/** Grain colour at 100: the share of each channel's own grain. */
export const GRAIN_COLOR_MAX = 0.6;
/** The B&W mixer at ±100 changes a fully coloured band's luminance by this many stops. */
export const BW_STOPS = 1.5;
/** Grading wheel luminance at ±100, in OkLab L. */
const GRADE_LUM = 0.1;

export function paramsOf(r: Recipe, seed = 0, space: PictureSpace = 'srgb'): Params {
  // Only the legacy looks are a profile on top; a look of today has already written its values into the sliders.
  const look = r.look ? legacyLookById(r.look.id) : null;
  const lookAmount = look && r.look ? r.look.amount : 0;
  const sliderGrain = Math.pow(r.effects.grain / 100, GRAIN_CURVE);
  const lookGrain = look && r.look?.grain ? look.grain.amount * lookAmount : 0;
  const curves = [r.curve.rgb, r.curve.r, r.curve.g, r.curve.b];
  const parametric = [r.curve.shadows, r.curve.darks, r.curve.lights, r.curve.highlights];
  const curveOn = !curves.every(isIdentityCurve) || parametric.some((v) => v !== 0);
  const vivid = r.profile === 'vivid';
  const g = r.grading;
  return {
    space: SPACES[space],
    wb: whiteBalanceMatrix(r.color.temp, r.color.tint),
    exposure: Math.pow(2, r.light.exposure),
    look: look && lookAmount > 0 ? lookParams(look) : null,
    lookAmount,
    highlights: r.light.highlights / 100,
    shadows: r.light.shadows / 100,
    whites: r.light.whites / 100,
    blacks: r.light.blacks / 100,
    contrast: r.light.contrast / 100 + (vivid ? VIVID_CONTRAST : 0),
    curve: curveOn ? buildCurveLut(r.curve) : null,
    vibrance: r.color.vibrance / 100,
    saturation: vivid ? (1 + r.color.saturation / 100) * VIVID_CHROMA - 1 : r.color.saturation / 100,
    mixerH: BANDS.map((b) => (r.mixer[b].h / 100) * 30),
    mixerS: BANDS.map((b) => r.mixer[b].s / 100),
    mixerL: BANDS.map((b) => r.mixer[b].l / 100),
    mono: r.profile === 'mono' ? BANDS.map((b) => (r.bw[b] / 100) * BW_STOPS) : null,
    gradeShadows: ab(g.shadows.h, g.shadows.c, 0.0012),
    gradeMidtones: ab(g.midtones.h, g.midtones.c, 0.0012),
    gradeHighlights: ab(g.highlights.h, g.highlights.c, 0.0012),
    gradeGlobal: ab(g.global.h, g.global.c, 0.0012),
    // Positive balance moves the split down, so the highlights' wheel reaches further (Lightroom's direction).
    gradePivot: 0.5 - (g.balance / 100) * 0.25,
    gradeBlend: g.blending / 50,
    gradeLum: [g.shadows.l, g.midtones.l, g.highlights.l, g.global.l].map((v) => (v / 100) * GRADE_LUM) as [number, number, number, number],
    clarity: r.effects.clarity / 100,
    texture: r.effects.texture / 100,
    dehaze: r.effects.dehaze / 100,
    masks: r.masks,
    heal: r.heal,
    vignette: r.effects.vignette / 100,
    grainAmount: Math.hypot(sliderGrain, lookGrain),
    grainCells: look && lookGrain > sliderGrain ? look.grain.size : grainCellsOf(r.effects.grainSize),
    grainRoughness: r.effects.grainRoughness / 100,
    // Black and white has one grain: its dye-free silver has no colour layers.
    grainColor: r.profile === 'mono' ? 0 : (r.effects.grainColor / 100) * GRAIN_COLOR_MAX,
    halation: halationOf(r.effects, Math.pow(2, r.light.exposure)),
    bloom: bloomOf(r.effects),
    sharpen: r.effects.sharpen / 100,
    seed: seed >>> 0,
  };
}
