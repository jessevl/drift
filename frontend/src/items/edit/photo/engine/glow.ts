/**
 * @file glow.ts
 * @description Halation and bloom, the two glows of the pipeline, on the CPU: the reference the WebGL passes (glslGlow.ts, gpuGlow.ts) follow step by step. Both glows are computed from the whole picture after white balance, exposure and dehaze, in linear light, and added there, before tone:
 *
 * 1. The glow grid: every source pixel belongs to one cell of a grid of at most GLOW_GRID cells on the long edge, the
 *    same grid for the screen proxy and the full-size original, so the glow does not depend on the size it is rendered
 *    at. A cell holds the mean of its pixels' halation source (only light near or past the white the photo could
 *    record, clipped light counted many times brighter, so a small street light counts before it is averaged away)
 *    and bloom source (the picture, its highlights weighted up).
 * 2. A pyramid of 2 × 2 box reductions of each grid, and a separable Gaussian blur at the level where the blur's sigma
 *    is two to four cells: wide glows are blurred on small levels, so every radius costs the same.
 * 3. Each output pixel samples the blurred levels bilinearly at its own position and adds them: halation as a red to
 *    orange glow whose red spreads widest (a tight core and a wide tail mixed per channel, together a roughly
 *    exponential fall-off), bloom as a mix towards the blurred picture (lower micro-contrast) with its highlights
 *    spread, warm or cool.
 *
 * Used by: pixel.ts (developA), cpuRender.ts, exportRender.ts, gpuGlow.ts (the plan and the kernels).
 */
import { LUMA, M709_TO_2020, mul3, SPACES, type SpaceMatrices, type Vec3 } from './color';
import type { Params } from './params';

/** The glow grid's cells on the long edge (fewer for a smaller source: one cell per pixel). */
export const GLOW_GRID = 768;
/** The most source pixels a cell spans on one axis (the GPU pass's loop bound): sources up to 24,576 pixels. */
export const GLOW_MAX_SPAN = 32;
/** The largest blur kernel radius, in cells of the chosen level. */
export const GLOW_MAX_RADIUS = 16;
/** Halation's channel weights of the wide tail (the rest is the core): red spreads widest, blue not at all. */
export const HAL_WIDE: Vec3 = [0.7, 0.45, 0];
/**
 * How much brighter than its clipped value a white highlight counts: a light source is many times brighter than the
 * white the photo could record, so its glow is stronger than its pixel value says.
 */
export const HIGHLIGHT_BOOST = 3;
/** The luminance range over which a tone fades into the bloom's highlight glow. */
export const BLOOM_SOURCE: [number, number] = [0.25, 1];
/** The width of halation's soft knee below its threshold, as a fraction of the recorded white. */
export const HAL_KNEE = 0.06;
/**
 * How many times brighter than the recorded white a clipped light counts for halation: a street light or a sun glint
 * is many stops past what the photo could hold, a white wall is not. Film's halo is a few per cent of the light that
 * reaches the base, so only a light this far over makes a visible one; light past the threshold that is not clipped
 * adds a faint halo at most.
 */
export const HAL_CLIPPED = 150;
/** The share of a halation source's blurred light that comes back as halo, before it saturates. */
export const HAL_GAIN = 0.1;
/** The most light halation at 100 adds to a pixel (linear), approached softly, so a large blown area cannot paint a solid red band. */
export const HAL_MAX = 0.25;

export interface HalationParams {
  /** Strength of the added glow (0 to 1): a share of the full halo, so a trace stays a trace even next to a street light. */
  amount: number;
  /**
   * The brightest channel's linear value where the glow starts (with a soft knee below), after exposure. Halation is
   * worked in the picture's own channels (sRGB or Display P3), the ones its clipping happened in.
   */
  threshold: number;
  /** The recorded white after exposure (the exposure factor): what counts as clipped. */
  clip: number;
  /** Gaussian sigmas of the tight core and the wide tail, as fractions of the picture's diagonal. */
  core: number;
  wide: number;
  /** The glow's colour per channel of the picture's space: red 1, green for orange, no blue (the yellow filter layer keeps blue light from the base). */
  tint: Vec3;
}

export interface BloomParams {
  /** How far each pixel moves towards its softened neighbourhood (0 to 0.5), and how much highlight glow it gets. */
  amount: number;
  /** Sigmas of the medium blur (the softening) and the wide blur (the highlights' glow), as fractions of the diagonal. */
  medium: number;
  wide: number;
  /** The glow's colour per working-space channel, luminance 1. */
  tint: Vec3;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lum = (c: Vec3) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];

/**
 * The glow parameters of the effects sliders, or null for a glow that is off. Halation's threshold is a share of the
 * recorded white (75 % at 0 to only clipped light at 100) taken through the exposure factor, so brightening a photo
 * strengthens the halo of its lights without turning its lit windows and white walls into new ones.
 */
export function halationOf(fx: { halation: number; halationRadius: number; halationThreshold: number; halationColor: number }, exposure = 1): HalationParams | null {
  if (fx.halation <= 0) return null;
  const wide = 0.0065 * Math.pow(2, fx.halationRadius / 30);
  const u = fx.halationColor / 100;
  const threshold = (0.75 + (0.25 * fx.halationThreshold) / 100) * exposure;
  return { amount: fx.halation / 100, threshold, clip: exposure, core: 0.35 * wide, wide, tint: [1, 0.1 + 0.35 * u, 0] };
}


export function bloomOf(fx: { bloom: number; bloomRadius: number; bloomWarmth: number }): BloomParams | null {
  if (fx.bloom <= 0) return null;
  const wide = 0.012 * Math.pow(2, fx.bloomRadius / 40);
  const w = fx.bloomWarmth / 100;
  const t = mul3(M709_TO_2020, [1 + 0.1 * w, 1 + 0.02 * w, 1 - 0.12 * w]);
  const y = lum(t);
  return { amount: (fx.bloom / 100) * 0.5, medium: 0.2 * wide, wide, tint: [t[0] / y, t[1] / y, t[2] / y] };
}

// --- The grid ---------------------------------------------------------------------------------------------------------

/** The glow grid of a W × H source. */
export function gridSize(W: number, H: number): [number, number] {
  const s = Math.min(1, GLOW_GRID / Math.max(W, H));
  return [Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s))];
}

/**
 * The first source pixel of cell i of n cells over N pixels. Pixel x belongs to cell ⌊(2x + 1)·n / 2N⌋, the cell its
 * centre falls in; integer arithmetic, so the GPU pass finds the same pixels.
 */
export function cellStart(i: number, n: number, N: number): number {
  const num = 2 * i * N - n;
  return num <= 0 ? 0 : Math.floor((num + 2 * n - 1) / (2 * n));
}

/** A clipped highlight's estimated brightness over its pixel value (1 below 0.9, 1 + HIGHLIGHT_BOOST at white). */
const boost = (Y: number) => 1 + HIGHLIGHT_BOOST * smooth(0.9, 1, Y);

/**
 * The halation source of a working-space pixel, in the picture's own channels (the ones its clipping happened in):
 * each channel where it reaches the threshold (fading in over the knee below it), counted HAL_CLIPPED times brighter
 * where it is clipped. Channel by channel, as each film layer is exposed by its own light: a red neon tube whose red is
 * clipped spreads red like a white lamp, while a blue neon tube or a sky whose blue is clipped spreads no red.
 */
export function halationSource(c: Vec3, threshold: number, clip: number, space: SpaceMatrices = SPACES.srgb): Vec3 {
  const q = mul3(space.fromWork, c);
  const ch = (v: number) => Math.max(0, v) * smooth(threshold - HAL_KNEE * clip, threshold, v) * (1 + HAL_CLIPPED * smooth(0.97 * clip, clip, v));
  return [ch(q[0]), ch(q[1]), ch(q[2])];
}

/** The bloom's highlight source of a pixel: the light tones, fading in from mid grey, clipped ones boosted. */
export function bloomSource(c: Vec3): Vec3 {
  const Y = lum(c);
  const k = smooth(BLOOM_SOURCE[0], BLOOM_SOURCE[1], Y) * boost(Y);
  return [Math.max(0, c[0]) * k, Math.max(0, c[1]) * k, Math.max(0, c[2]) * k];
}

/** Grids of RGB cell means (three floats per cell): halation's source, and bloom's picture and highlight source. */
export interface GlowGrid {
  w: number;
  h: number;
  hal: Float32Array | null;
  bloom: Float32Array | null;
  bloomHi: Float32Array | null;
}

/**
 * Builds the glow grid of a W × H source a band of rows at a time, so a full-size export never holds more than a band:
 * `add` takes rows y0… of linear pixels (after white balance, exposure and dehaze) through `pixel(x, y)`.
 */
export class GlowGridBuilder {
  readonly w: number;
  readonly h: number;
  private readonly hal: Float64Array | null;
  private readonly bloom: Float64Array | null;
  private readonly bloomHi: Float64Array | null;
  private readonly cellX: Int32Array;
  private readonly cellY: Int32Array;

  constructor(
    readonly W: number,
    readonly H: number,
    private readonly P: Pick<Params, 'halation' | 'bloom' | 'space'>,
  ) {
    [this.w, this.h] = gridSize(W, H);
    this.hal = P.halation ? new Float64Array(this.w * this.h * 3) : null;
    this.bloom = P.bloom ? new Float64Array(this.w * this.h * 3) : null;
    this.bloomHi = P.bloom ? new Float64Array(this.w * this.h * 3) : null;
    this.cellX = Int32Array.from({ length: W }, (_, x) => Math.floor(((2 * x + 1) * this.w) / (2 * W)));
    this.cellY = Int32Array.from({ length: H }, (_, y) => Math.floor(((2 * y + 1) * this.h) / (2 * H)));
  }

  add(y0: number, rows: number, pixel: (x: number, y: number) => Vec3): void {
    const halation = this.P.halation;
    for (let y = y0; y < Math.min(this.H, y0 + rows); y++) {
      const row = (this.cellY[y] ?? 0) * this.w;
      for (let x = 0; x < this.W; x++) {
        const c = pixel(x, y);
        const o = (row + (this.cellX[x] ?? 0)) * 3;
        if (this.hal && halation) {
          const t = halationSource(c, halation.threshold, halation.clip, this.P.space);
          this.hal[o] = (this.hal[o] ?? 0) + t[0];
          this.hal[o + 1] = (this.hal[o + 1] ?? 0) + t[1];
          this.hal[o + 2] = (this.hal[o + 2] ?? 0) + t[2];
        }
        if (this.bloom && this.bloomHi) {
          const s = bloomSource(c);
          this.bloom[o] = (this.bloom[o] ?? 0) + Math.max(0, c[0]);
          this.bloom[o + 1] = (this.bloom[o + 1] ?? 0) + Math.max(0, c[1]);
          this.bloom[o + 2] = (this.bloom[o + 2] ?? 0) + Math.max(0, c[2]);
          this.bloomHi[o] = (this.bloomHi[o] ?? 0) + s[0];
          this.bloomHi[o + 1] = (this.bloomHi[o + 1] ?? 0) + s[1];
          this.bloomHi[o + 2] = (this.bloomHi[o + 2] ?? 0) + s[2];
        }
      }
    }
  }

  /** The cell means. */
  done(): GlowGrid {
    const mean = (sum: Float64Array | null) => {
      if (!sum) return null;
      const out = new Float32Array(sum.length);
      for (let j = 0; j < this.h; j++) {
        const rows = cellStart(j + 1, this.h, this.H) - cellStart(j, this.h, this.H);
        for (let i = 0; i < this.w; i++) {
          const n = Math.max(1, rows * (cellStart(i + 1, this.w, this.W) - cellStart(i, this.w, this.W)));
          const o = (j * this.w + i) * 3;
          for (let c = 0; c < 3; c++) out[o + c] = (sum[o + c] ?? 0) / n;
        }
      }
      return out;
    };
    return { w: this.w, h: this.h, hal: mean(this.hal), bloom: mean(this.bloom), bloomHi: mean(this.bloomHi) };
  }
}

// --- Pyramid and blur ------------------------------------------------------------------------------------------------

/** The level a blur of sigma (in grid cells) runs on, and its kernel (one side, weight 0 the centre, float32 as the GPU gets it). */
export interface BlurPlan {
  level: number;
  kernel: Float32Array;
}

/** The deepest level of a gw × gh grid that still has four cells each way (at most six). */
export function maxLevel(gw: number, gh: number): number {
  let k = 0;
  while (k < 6 && Math.ceil(gw / 2 ** (k + 1)) >= 4 && Math.ceil(gh / 2 ** (k + 1)) >= 4) k++;
  return k;
}

/** The level where a blur of `sigma` grid cells is two to four cells wide (or the nearest there is), and its kernel. */
export function blurPlan(sigma: number, gw: number, gh: number): BlurPlan {
  const top = maxLevel(gw, gh);
  let level = 0;
  while (level < top && sigma / 2 ** (level + 1) >= 2) level++;
  const s = sigma / 2 ** level;
  const radius = s < 0.3 ? 0 : Math.min(GLOW_MAX_RADIUS, Math.ceil(3 * s));
  const k = new Float64Array(radius + 1);
  let sum = 0;
  for (let i = 0; i <= radius; i++) {
    k[i] = radius === 0 ? 1 : Math.exp(-(i * i) / (2 * s * s));
    sum += (k[i] ?? 0) * (i === 0 ? 1 : 2);
  }
  return { level, kernel: Float32Array.from(k, (v) => v / sum) };
}

/** One 2 × 2 box reduction of an RGB grid; an odd last row or column averages with itself. */
export function reduce(data: Float32Array, w: number, h: number): { w: number; h: number; data: Float32Array } {
  const ow = Math.ceil(w / 2);
  const oh = Math.ceil(h / 2);
  const out = new Float32Array(ow * oh * 3);
  for (let j = 0; j < oh; j++)
    for (let i = 0; i < ow; i++) {
      const x0 = 2 * i;
      const x1 = Math.min(w - 1, 2 * i + 1);
      const y0 = 2 * j;
      const y1 = Math.min(h - 1, 2 * j + 1);
      for (let c = 0; c < 3; c++) {
        const at = (x: number, y: number) => data[(y * w + x) * 3 + c] ?? 0;
        out[(j * ow + i) * 3 + c] = (at(x0, y0) + at(x1, y0) + at(x0, y1) + at(x1, y1)) * 0.25;
      }
    }
  return { w: ow, h: oh, data: out };
}

/** A separable blur of an RGB grid with clamped edges, horizontal then vertical. */
export function blurGrid(data: Float32Array, w: number, h: number, kernel: Float32Array): Float32Array {
  const r = kernel.length - 1;
  if (r === 0) return data;
  const pass = (input: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(input.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (let k = -r; k <= r; k++) {
            const xx = Math.min(w - 1, Math.max(0, x + dx * k));
            const yy = Math.min(h - 1, Math.max(0, y + dy * k));
            s += (kernel[Math.abs(k)] ?? 0) * (input[(yy * w + xx) * 3 + c] ?? 0);
          }
          out[(y * w + x) * 3 + c] = s;
        }
    return out;
  };
  return pass(pass(data, 1, 0), 0, 1);
}

/** A blurred level of a glow grid, and the scale from source pixels to its cells. */
export interface GlowLevel {
  w: number;
  h: number;
  data: Float32Array;
  scaleX: number;
  scaleY: number;
}

/** The glow grid's sigma in cells for a sigma that is a fraction of the diagonal. */
export const sigmaCells = (fraction: number, gw: number, gh: number): number => fraction * Math.hypot(gw, gh);

/** A grid blurred at a sigma (a fraction of the diagonal), on the level its plan picks. */
function blurred(grid: Float32Array, gw: number, gh: number, W: number, H: number, sigma: number): GlowLevel {
  const plan = blurPlan(sigmaCells(sigma, gw, gh), gw, gh);
  let l = { w: gw, h: gh, data: grid };
  for (let k = 1; k <= plan.level; k++) l = reduce(l.data, l.w, l.h);
  return { w: l.w, h: l.h, data: blurGrid(l.data, l.w, l.h, plan.kernel), scaleX: gw / W / 2 ** plan.level, scaleY: gh / H / 2 ** plan.level };
}

/** The blurred glows of a picture, ready to sample: halation's core and wide tail, bloom's softened picture and highlight glow. */
export interface GlowMaps {
  halation: [GlowLevel, GlowLevel] | null;
  bloom: [GlowLevel, GlowLevel] | null;
}

export function glowMaps(grid: GlowGrid, P: Pick<Params, 'halation' | 'bloom'>, W: number, H: number): GlowMaps {
  const { w, h } = grid;
  return {
    halation: P.halation && grid.hal ? [blurred(grid.hal, w, h, W, H, P.halation.core), blurred(grid.hal, w, h, W, H, P.halation.wide)] : null,
    bloom: P.bloom && grid.bloom && grid.bloomHi ? [blurred(grid.bloom, w, h, W, H, P.bloom.medium), blurred(grid.bloomHi, w, h, W, H, P.bloom.wide)] : null,
  };
}

/** Bilinear sample of a blurred level at source pixel (sx, sy) (integer positions), clamped at the edges. */
export function sampleLevel(l: GlowLevel, sx: number, sy: number): Vec3 {
  const fx = (sx + 0.5) * l.scaleX - 0.5;
  const fy = (sy + 0.5) * l.scaleY - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const out: Vec3 = [0, 0, 0];
  const at = (x: number, y: number, c: number) => l.data[(Math.min(l.h - 1, Math.max(0, y)) * l.w + Math.min(l.w - 1, Math.max(0, x))) * 3 + c] ?? 0;
  for (let c = 0; c < 3; c++) {
    const top = at(x0, y0, c) * (1 - tx) + at(x0 + 1, y0, c) * tx;
    const bottom = at(x0, y0 + 1, c) * (1 - tx) + at(x0 + 1, y0 + 1, c) * tx;
    out[c] = top * (1 - ty) + bottom * ty;
  }
  return out;
}

/** The glows' samples at one pixel: bloom's softened picture and highlight glow, halation's core and wide tail. */
export interface GlowSample {
  bloomMedium: Vec3;
  bloomWide: Vec3;
  halCore: Vec3;
  halWide: Vec3;
}

export function sampleGlow(g: GlowMaps, sx: number, sy: number): GlowSample {
  const zero: Vec3 = [0, 0, 0];
  return {
    bloomMedium: g.bloom ? sampleLevel(g.bloom[0], sx, sy) : zero,
    bloomWide: g.bloom ? sampleLevel(g.bloom[1], sx, sy) : zero,
    halCore: g.halation ? sampleLevel(g.halation[0], sx, sy) : zero,
    halWide: g.halation ? sampleLevel(g.halation[1], sx, sy) : zero,
  };
}

/**
 * Bloom, then halation, added to a linear pixel `c`. Bloom moves the pixel towards its softened neighbourhood (the light
 * a diffusion filter scatters, which lowers micro-contrast and lifts the dark next to the light) and adds the glow of
 * the highlights, both in the filter's tint; it adds only what its blur brings beyond the pixel's own source, so a
 * broad bright area stays as it is.
 *
 * Halation is the light that crossed the film, bounced off its base and exposed the red (and a little the green)
 * layer again around the source. It is added everywhere, the source's own edge included, so the halo starts at the
 * light and falls off smoothly instead of leaving a dark gap and a hard ring; it saturates softly (HAL_MAX) and keeps its hue as it does, and a
 * pixel receives it in proportion to how far it is from white, as film's shoulder hides added exposure in what is
 * already nearly white: the dark around a lamp turns red-orange, the lamp's own blown core and a white wall do not.
 */
export function applyGlow(c: Vec3, s: GlowSample, P: Pick<Params, 'halation' | 'bloom' | 'space'>): Vec3 {
  let out = c;
  const b = P.bloom;
  if (b) {
    const own = bloomSource(c);
    const g = (i: 0 | 1 | 2) => out[i] + b.amount * ((s.bloomMedium[i] + Math.max(s.bloomWide[i] - own[i], 0)) * b.tint[i] - out[i]);
    out = [g(0), g(1), g(2)];
  }
  const h = P.halation;
  if (h) {
    const k = ([0, 1, 2] as const).map((i) => HAL_GAIN * h.tint[i] * (HAL_WIDE[i] * s.halWide[i] + (1 - HAL_WIDE[i]) * s.halCore[i]));
    const km = Math.max(k[0] ?? 0, k[1] ?? 0, k[2] ?? 0);
    // Saturates the strongest channel and scales the others with it, so the halo keeps its hue instead of turning yellow.
    const open = (1 - Math.min(1, Math.max(0, lum(out)))) ** 2;
    const f = km > 0 ? ((h.amount * HAL_MAX * (1 - Math.exp(-km / HAL_MAX))) / km) * open : 0;
    const add = mul3(P.space.toWork, [(k[0] ?? 0) * f, (k[1] ?? 0) * f, (k[2] ?? 0) * f]);
    out = [out[0] + add[0], out[1] + add[1], out[2] + add[2]];
  }
  return out;
}
