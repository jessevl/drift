/**
 * @file recipe.ts
 * @description The photo editor's recipe: what a person changed, never pixels. Stored on the file version as `meta.edit.recipe` (format version `v`); the default recipe, the migrations that bring an older format up to date, a defensive reader for whatever the server sends back, and the groups that "Copy edits" and "Paste edits" move between photos.
 * Used by: the editor UI, the render passes (params.ts), the paste queue.
 */
import { readHeal, readMasks, type HealSpot, type Mask } from './local';

/**
 * The recipe format. 1: the global edits with an always empty `masks`. 2: masks, heal and clone spots
 * (`heal`) and dehaze (`effects.dehaze`). 3: the profile (Color, Vivid, B&W), the B&W mixer, the global grading wheel,
 * each wheel's luminance and the grading's blending, grain size and roughness, and grading balance turned round to
 * Lightroom's direction (positive favours the highlights). 4: halation, bloom and colour grain (`effects.halation…`,
 * `effects.bloom…`, `effects.grainColor`); a version 3 recipe reads them as off and renders as it did. 5: the grain
 * Amount on a new curve that reaches heavy grain at 100 (params.ts, GRAIN_CURVE); an older recipe's Amount is converted
 * to the value that gives its old grain. 6: grain Size on a finer scale (params.ts, grainCellsOf); an older recipe's
 * Size is converted to the value that gives its old grain cells (Sizes coarser than the new scale's end, above 42, come
 * back at its coarsest).
 */
export const RECIPE_VERSION = 6;

/** Format 4 and older: grain Amount 100 was a grain amplitude of this much, in a straight line from 0. */
const V4_GRAIN_AT_100 = 0.12;
/** Format 5's grain curve (params.ts GRAIN_CURVE; kept here so a migration never changes with it). */
const V5_GRAIN_CURVE = 1.25;

/** Format 6's grain Size scale (params.ts GRAIN_CELLS_FINE, GRAIN_CELLS_COARSE, GRAIN_SIZE_CURVE; frozen here). */
const V6_CELLS_FINE = 4800;
const V6_CELLS_COARSE = 1000;
const V6_SIZE_CURVE = 1.4;

/** The format 6 grain Size that gives the grain cells a format 5 Size gave (1,600 cells at 25, doubling every 25). */
export function grainSizeFromV5(size: number): number {
  const cells = 1600 * Math.pow(2, (25 - Math.min(100, Math.max(0, size))) / 25);
  if (cells >= V6_CELLS_FINE) return 0;
  if (cells <= V6_CELLS_COARSE) return 100;
  return 100 * Math.pow(Math.log(cells / V6_CELLS_FINE) / Math.log(V6_CELLS_COARSE / V6_CELLS_FINE), 1 / V6_SIZE_CURVE);
}

/** The format 5 grain Amount that gives the grain a format 4 Amount gave. */
export function grainFromV4(amount: number): number {
  return amount > 0 ? 100 * Math.pow((V4_GRAIN_AT_100 * Math.min(100, amount)) / 100, 1 / V5_GRAIN_CURVE) : 0;
}

/** The base rendering a photo starts from: as it is, Vivid (more contrast and colour), or black and white through the B&W mixer. */
export const PROFILES = ['color', 'vivid', 'mono'] as const;
export type Profile = (typeof PROFILES)[number];

/** The eight hue bands of the colour mixer and the looks, in OkLCh hue order. */
export const BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
export type Band = (typeof BANDS)[number];

export interface MixerBand {
  /** Hue shift, −100 to 100 (±30°). */
  h: number;
  /** Saturation, −100 to 100. */
  s: number;
  /** Luminance, −100 to 100. */
  l: number;
}

export interface GradeWheel {
  /** Hue in degrees (OkLCh). */
  h: number;
  /** Strength, 0 to 100. */
  c: number;
  /** Luminance, −100 to 100. */
  l: number;
}

export interface Recipe {
  v: number;
  light: { exposure: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number };
  color: { temp: number; tint: number; vibrance: number; saturation: number };
  curve: {
    /** Point curves as [input, output] pairs from 0 to 1, sorted, the ends included. */
    rgb: [number, number][];
    r: [number, number][];
    g: [number, number][];
    b: [number, number][];
    /** The parametric regions of the master curve, −100 to 100. */
    shadows: number;
    darks: number;
    lights: number;
    highlights: number;
  };
  /** The base rendering; `mono` makes the photo black and white through `bw`. */
  profile: Profile;
  mixer: Record<Band, MixerBand>;
  /** The B&W mixer: how much lighter or darker each colour turns in black and white, −100 to 100. */
  bw: Record<Band, number>;
  /**
   * Balance is −100 (shadows' wheel reaches further) to 100 (highlights' wheel does); blending (0 to 100, 50 by
   * default) is how far the shadows' and highlights' wheels overlap.
   */
  grading: { shadows: GradeWheel; midtones: GradeWheel; highlights: GradeWheel; global: GradeWheel; balance: number; blending: number };
  /**
   * Dehaze is −100 (adds atmosphere) to 100. Grain size and roughness are 0 to 100 (25 and 50 by default, as in
   * Lightroom); grain colour (0 to 100) is the share of grain each colour layer has of its own. Halation (red glow
   * around highlights, as film without an anti-halation layer shows) and bloom (a diffusion filter's soft glow) are 0
   * to 100, with their radius (50 by default), halation's threshold (60) and colour (0 deep red to 100 orange, 30), and
   * bloom's warmth (−100 to 100, 0).
   */
  effects: {
    clarity: number;
    texture: number;
    dehaze: number;
    vignette: number;
    grain: number;
    grainSize: number;
    grainRoughness: number;
    grainColor: number;
    halation: number;
    halationRadius: number;
    halationThreshold: number;
    halationColor: number;
    bloom: number;
    bloomRadius: number;
    bloomWarmth: number;
    sharpen: number;
  };
  geometry: {
    /** Fractions (0 to 1) of the picture after the quarter turns. */
    crop: { x: number; y: number; w: number; h: number };
    /** Straightening in degrees, −45 to 45. */
    angle: number;
    flipH: boolean;
    flipV: boolean;
    /** Clockwise quarter turns in degrees: 0, 90, 180 or 270. */
    rotate: number;
    /** The crop's aspect ratio as chosen ("free", "original", "1:1", …); only the UI uses it. */
    ratio: string;
  };
  masks: Mask[];
  /** Heal and clone spots, applied in order to the original's pixels before anything else. */
  heal: HealSpot[];
  /**
   * The film look last applied and at what amount (0 to 1). A look writes its values into the sliders above, so this
   * only names it; the nine `legacy` looks are still applied on top as a profile, with `grain`
   * saying whether their grain is on.
   */
  look: { id: string; amount: number; grain: boolean } | null;
}

const IDENTITY_CURVE: [number, number][] = [
  [0, 0],
  [1, 1],
];

/** The effects at rest. */
const EFFECT_DEFAULTS: Recipe['effects'] = {
  clarity: 0,
  texture: 0,
  dehaze: 0,
  vignette: 0,
  grain: 0,
  grainSize: 25,
  grainRoughness: 50,
  grainColor: 0,
  halation: 0,
  halationRadius: 50,
  halationThreshold: 60,
  halationColor: 30,
  bloom: 0,
  bloomRadius: 50,
  bloomWarmth: 0,
  sharpen: 0,
};

const zeroBand = (): MixerBand => ({ h: 0, s: 0, l: 0 });
const zeroWheel = (): GradeWheel => ({ h: 0, c: 0, l: 0 });

export function defaultRecipe(): Recipe {
  return {
    v: RECIPE_VERSION,
    light: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 },
    color: { temp: 0, tint: 0, vibrance: 0, saturation: 0 },
    curve: { rgb: IDENTITY_CURVE.map((p) => [...p] as [number, number]), r: [...IDENTITY_CURVE], g: [...IDENTITY_CURVE], b: [...IDENTITY_CURVE], shadows: 0, darks: 0, lights: 0, highlights: 0 },
    profile: 'color',
    mixer: Object.fromEntries(BANDS.map((b) => [b, zeroBand()])) as Record<Band, MixerBand>,
    bw: Object.fromEntries(BANDS.map((b) => [b, 0])) as Record<Band, number>,
    grading: { shadows: zeroWheel(), midtones: zeroWheel(), highlights: zeroWheel(), global: zeroWheel(), balance: 0, blending: 50 },
    effects: { ...EFFECT_DEFAULTS },
    geometry: { crop: { x: 0, y: 0, w: 1, h: 1 }, angle: 0, flipH: false, flipV: false, rotate: 0, ratio: 'free' },
    masks: [],
    heal: [],
    look: null,
  };
}

// --- Reading ---------------------------------------------------------------------------------------------------------

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown, lo: number, hi: number, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

function readCurve(v: unknown): [number, number][] {
  if (!Array.isArray(v)) return IDENTITY_CURVE.map((p) => [...p] as [number, number]);
  const pts = v
    .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number' && typeof p[1] === 'number')
    .map(([x, y]) => [num(x, 0, 1), num(y, 0, 1)] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const unique = pts.filter((p, i) => i === 0 || p[0] - (pts[i - 1]?.[0] ?? -1) > 1e-4);
  if (unique.length < 2) return IDENTITY_CURVE.map((p) => [...p] as [number, number]);
  return unique.slice(0, 16);
}

const wheel = (v: unknown): GradeWheel => {
  const o = obj(v);
  return { h: num(o.h, 0, 360), c: num(o.c, 0, 100), l: num(o.l, -100, 100) };
};

type Raw = Record<string, unknown>;

/**
 * Steps that bring a recipe of format v up to v + 1, keyed by v. A recipe is migrated in code when it is read, never
 * on the server, so an old version keeps its recipe as it was saved.
 */
const MIGRATIONS: Record<number, (o: Raw) => Raw> = {
  // Version 1 had no local edits: its `masks` was always empty, and dehaze did not exist.
  1: (o) => ({ ...o, v: 2, masks: [], heal: [], effects: { ...obj(o.effects), dehaze: 0 } }),
  // Version 2 split the grading the other way round (positive balance favoured the shadows); the new fields read as
  // their defaults, which render as version 2 did.
  2: (o) => {
    const grading = obj(o.grading);
    const balance = typeof grading.balance === 'number' ? -grading.balance : 0;
    return { ...o, v: 3, grading: { ...grading, balance: balance === 0 ? 0 : balance } };
  },
  // Version 3 had no halation, bloom or colour grain; they read as off, so it renders as it did.
  3: (o) => ({ ...o, v: 4 }),
  // Version 4's grain Amount was on a much weaker scale; it becomes the Amount that gives the same grain.
  4: (o) => {
    const fx = obj(o.effects);
    return typeof fx.grain === 'number' && Number.isFinite(fx.grain) ? { ...o, v: 5, effects: { ...fx, grain: grainFromV4(fx.grain) } } : { ...o, v: 5 };
  },
  // Version 5's grain Size was on a coarser scale; with grain on, it becomes the Size that gives the same grain cells
  // (with grain off the Size shows nothing, so it is left as it is).
  5: (o) => {
    const fx = obj(o.effects);
    if (typeof fx.grain !== 'number' || !(fx.grain > 0)) return { ...o, v: 6 };
    const size = typeof fx.grainSize === 'number' && Number.isFinite(fx.grainSize) ? fx.grainSize : 25;
    return { ...o, v: 6, effects: { ...fx, grainSize: grainSizeFromV5(size) } };
  },
};

/** The recipe brought up to RECIPE_VERSION; a recipe without a version is read as version 1. */
export function migrateRecipe(input: unknown): Raw {
  let o = obj(input);
  let v = typeof o.v === 'number' && Number.isInteger(o.v) && o.v >= 1 ? o.v : 1;
  while (v < RECIPE_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) break;
    o = step(o);
    v++;
  }
  return o;
}

/** A recipe from anything (the server's JSON, the clipboard): migrated, unknown fields dropped, numbers clamped to their range. */
export function readRecipe(input: unknown): Recipe {
  const r = defaultRecipe();
  const o = migrateRecipe(input);
  const light = obj(o.light);
  r.light = {
    exposure: num(light.exposure, -5, 5),
    contrast: num(light.contrast, -100, 100),
    highlights: num(light.highlights, -100, 100),
    shadows: num(light.shadows, -100, 100),
    whites: num(light.whites, -100, 100),
    blacks: num(light.blacks, -100, 100),
  };
  const color = obj(o.color);
  r.color = { temp: num(color.temp, -100, 100), tint: num(color.tint, -100, 100), vibrance: num(color.vibrance, -100, 100), saturation: num(color.saturation, -100, 100) };
  const curve = obj(o.curve);
  r.curve = {
    rgb: readCurve(curve.rgb),
    r: readCurve(curve.r),
    g: readCurve(curve.g),
    b: readCurve(curve.b),
    shadows: num(curve.shadows, -100, 100),
    darks: num(curve.darks, -100, 100),
    lights: num(curve.lights, -100, 100),
    highlights: num(curve.highlights, -100, 100),
  };
  r.profile = PROFILES.find((p) => p === o.profile) ?? 'color';
  const mixer = obj(o.mixer);
  const bw = obj(o.bw);
  for (const band of BANDS) {
    const m = obj(mixer[band]);
    r.mixer[band] = { h: num(m.h, -100, 100), s: num(m.s, -100, 100), l: num(m.l, -100, 100) };
    r.bw[band] = num(bw[band], -100, 100);
  }
  const grading = obj(o.grading);
  r.grading = {
    shadows: wheel(grading.shadows),
    midtones: wheel(grading.midtones),
    highlights: wheel(grading.highlights),
    global: wheel(grading.global),
    balance: num(grading.balance, -100, 100),
    blending: num(grading.blending, 0, 100, 50),
  };
  const fx = obj(o.effects);
  r.effects = {
    clarity: num(fx.clarity, -100, 100),
    texture: num(fx.texture, -100, 100),
    dehaze: num(fx.dehaze, -100, 100),
    vignette: num(fx.vignette, -100, 100),
    grain: num(fx.grain, 0, 100),
    grainSize: num(fx.grainSize, 0, 100, 25),
    grainRoughness: num(fx.grainRoughness, 0, 100, 50),
    grainColor: num(fx.grainColor, 0, 100),
    halation: num(fx.halation, 0, 100),
    halationRadius: num(fx.halationRadius, 0, 100, 50),
    halationThreshold: num(fx.halationThreshold, 0, 100, 60),
    halationColor: num(fx.halationColor, 0, 100, 30),
    bloom: num(fx.bloom, 0, 100),
    bloomRadius: num(fx.bloomRadius, 0, 100, 50),
    bloomWarmth: num(fx.bloomWarmth, -100, 100),
    sharpen: num(fx.sharpen, 0, 100),
  };
  const geo = obj(o.geometry);
  const crop = obj(geo.crop);
  const w = num(crop.w, 0.02, 1, 1);
  const h = num(crop.h, 0.02, 1, 1);
  const rotate = num(geo.rotate, 0, 270);
  r.geometry = {
    crop: { x: num(crop.x, 0, 1 - w), y: num(crop.y, 0, 1 - h), w, h },
    angle: num(geo.angle, -45, 45),
    flipH: geo.flipH === true,
    flipV: geo.flipV === true,
    rotate: Math.round(rotate / 90) * 90,
    ratio: typeof geo.ratio === 'string' && geo.ratio.length <= 16 ? geo.ratio : 'free',
  };
  r.masks = readMasks(o.masks);
  r.heal = readHeal(o.heal);
  const look = obj(o.look);
  r.look = typeof look.id === 'string' && look.id.length > 0 && look.id.length <= 64 ? { id: look.id, amount: num(look.amount, 0, 1, 1), grain: look.grain !== false } : null;
  return r;
}

// --- Groups for copy and paste ---------------------------------------------------------------------------------------

/** What "Paste edits" can carry over; geometry, heal spots and masks are off by default because they rarely fit another photo. */
export const PASTE_GROUPS = ['light', 'whiteBalance', 'color', 'curve', 'mixer', 'grading', 'effects', 'look', 'geometry', 'heal', 'masks'] as const;
export type PasteGroup = (typeof PASTE_GROUPS)[number];

export const PASTE_GROUP_LABELS: Record<PasteGroup, string> = {
  light: 'Light',
  whiteBalance: 'White balance',
  color: 'Profile, vibrance and saturation',
  curve: 'Tone curve',
  mixer: 'Color and B&W mixers',
  grading: 'Color grading',
  effects: 'Effects',
  look: 'Look',
  geometry: 'Crop and straighten',
  heal: 'Heal and clone',
  masks: 'Masks',
};

export const DEFAULT_PASTE_GROUPS: PasteGroup[] = PASTE_GROUPS.filter((g) => g !== 'geometry' && g !== 'heal' && g !== 'masks');

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The target recipe with the chosen groups taken from the source. */
export function pasteRecipe(target: Recipe, source: Recipe, groups: readonly PasteGroup[]): Recipe {
  const out = clone(target);
  const s = clone(source);
  for (const g of groups) {
    if (g === 'light') out.light = s.light;
    else if (g === 'whiteBalance') out.color = { ...out.color, temp: s.color.temp, tint: s.color.tint };
    else if (g === 'color') {
      out.color = { ...out.color, vibrance: s.color.vibrance, saturation: s.color.saturation };
      out.profile = s.profile;
    } else if (g === 'curve') out.curve = s.curve;
    else if (g === 'mixer') {
      out.mixer = s.mixer;
      out.bw = s.bw;
    }
    else if (g === 'grading') out.grading = s.grading;
    else if (g === 'effects') out.effects = s.effects;
    else if (g === 'look') out.look = s.look;
    else if (g === 'heal') out.heal = s.heal;
    else if (g === 'masks') out.masks = s.masks;
    else out.geometry = s.geometry;
  }
  return out;
}

/** Whether the recipe changes nothing, so saving it would write the original again. */
export function isIdentity(r: Recipe): boolean {
  return JSON.stringify(readRecipe(r)) === JSON.stringify(defaultRecipe());
}

/** The recipe with every adjustment reset but the framing kept: the "before" of the compare views. */
export function framingOnly(r: Recipe): Recipe {
  return { ...defaultRecipe(), geometry: clone(r.geometry) };
}
