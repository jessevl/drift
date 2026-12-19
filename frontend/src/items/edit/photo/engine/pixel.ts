/**
 * @file pixel.ts
 * @description The CPU reference of every per-pixel pass, in the pipeline's fixed order: decode, white balance, exposure, dehaze, the film look, tone (highlights, shadows, whites, blacks on a guided-filter base), contrast, the tone curve, OkLCh colour (the B&W profile and mixer, vibrance, saturation, mixer, grading with its blending), clarity and texture, then vignette, grain and the output (gamut mapping, sRGB, dither, clipping overlay).
 *
 * glsl.ts is the same code in GLSL, line for line; change both together. The parity test holds them within 1/255.
 * Used by: cpuRender.ts, analysis.ts, the looks' guardrail tests.
 */
import { LUMA, M2020_TO_709, M709_TO_2020, OK_M1, OK_M1_INV, OK_M2, OK_M2_INV, SPACES, linearToSrgb, srgbToLinear, type Mat3, type SpaceMatrices, type Vec3 } from './color';
import { dehazePixel } from './dehaze';
import { applyGlow, type GlowSample } from './glow';
import type { LookParams, Params } from './params';

export const MID = Math.log2(0.18);
/** OkLCh hue centres of the eight bands: red, orange, yellow, green, aqua, blue, purple, magenta. */
export const BAND_CENTERS = [25, 55, 100, 145, 195, 255, 295, 340];
const BAND_NEXT = BAND_CENTERS.map((c, i) => ((BAND_CENTERS[(i + 1) % 8] ?? 0) - c + 360) % 360);
const BAND_PREV = BAND_CENTERS.map((c, i) => (c - (BAND_CENTERS[(i + 7) % 8] ?? 0) + 360) % 360);
export { BAND_NEXT, BAND_PREV };

export const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const m3 = (m: Mat3, r: number, g: number, b: number): Vec3 => [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b];
const lum = (c: Vec3) => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];
const cbrt = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 1 / 3);
const DEG = 180 / Math.PI;

/** Hue in degrees (0 to 360) of OkLab a and b; 0 for a grey, where the angle means nothing. */
function hueOf(a: number, b: number, C: number): number {
  if (C < 1e-9) return 0;
  const h = Math.atan2(b, a) * DEG;
  return h < 0 ? h + 360 : h;
}

export function oklab(c: Vec3): Vec3 {
  const l = m3(OK_M1, c[0], c[1], c[2]);
  return m3(OK_M2, cbrt(l[0]), cbrt(l[1]), cbrt(l[2]));
}

export function fromLab(lab: Vec3): Vec3 {
  const l = m3(OK_M2_INV, lab[0], lab[1], lab[2]);
  return m3(OK_M1_INV, l[0] * l[0] * l[0], l[1] * l[1] * l[1], l[2] * l[2] * l[2]);
}

const DECODE = Float64Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));

/** An 8-bit pixel of the picture's space (sRGB unless told otherwise) as linear Rec.2020. */
export function decode(r: number, g: number, b: number, toWork: Mat3 = M709_TO_2020): Vec3 {
  return m3(toWork, DECODE[r] ?? 0, DECODE[g] ?? 0, DECODE[b] ?? 0);
}

export function logLuma(c: Vec3): number {
  return Math.log2(Math.max(lum(c), 1e-7));
}

/** The weight (0 to 1) of band i at hue h; the eight weights always sum to 1. */
export function bandWeight(h: number, i: number): number {
  const d = ((((h - (BAND_CENTERS[i] ?? 0) + 540) % 360) + 360) % 360) - 180;
  const t = clamp01(d >= 0 ? 1 - d / (BAND_NEXT[i] ?? 1) : 1 + d / (BAND_PREV[i] ?? 1));
  return t * t * (3 - 2 * t);
}

/** 1 inside the skin band (about 40° to 70° of OkLCh hue), fading out over 15° on each side. */
export function skinProtect(h: number): number {
  return smoothstep(25, 40, h) * (1 - smoothstep(70, 85, h));
}

/** The look's characteristic curve on luminance: contrast in log exposure, a toe and a shoulder that roll off, a black lift. */
export function filmCurve(Y: number, L: LookParams): number {
  let x = Math.log2(Math.max(Y, 1e-7) / 0.18) * L.contrast;
  if (x > L.shoulderStart) x = L.shoulderStart + L.shoulderRange * (1 - Math.exp(-(x - L.shoulderStart) / L.shoulderRange));
  if (x < -L.toeStart) x = -L.toeStart - L.toeRange * (1 - Math.exp((x + L.toeStart) / L.toeRange));
  return L.blackLift + (1 - L.blackLift) * 0.18 * Math.pow(2, x);
}

/** The film look at an amount (0 to 1), blended in OkLab. `hal` is the halation map's value at the pixel. */
export function applyLook(c: Vec3, L: LookParams, amount: number, hal: number): Vec3 {
  const before = oklab(c);
  let col: Vec3 = c;
  if (L.mono) {
    const y = L.mono[0] * c[0] + L.mono[1] * c[1] + L.mono[2] * c[2];
    col = [y, y, y];
  }
  const Y = lum(col);
  const Y2 = filmCurve(Y, L);
  col = Y > 1e-6 ? [col[0] * (Y2 / Y), col[1] * (Y2 / Y), col[2] * (Y2 / Y)] : [Y2, Y2, Y2];
  if (L.halation) {
    const k = hal * L.halation.amount;
    col = [col[0] + k * L.halation.tint[0], col[1] + k * L.halation.tint[1], col[2] + k * L.halation.tint[2]];
  }
  const lab = oklab(col);
  let l = lab[0];
  let a = lab[1];
  let b = lab[2];
  if (!L.mono) {
    let C = Math.hypot(a, b);
    let h = hueOf(a, b, C);
    const p = skinProtect(h);
    let dh = 0;
    let dc = 0;
    let dl = 0;
    for (let i = 0; i < 8; i++) {
      const w = bandWeight(h, i);
      dh += w * (L.bandH[i] ?? 0);
      dc += w * (L.bandC[i] ?? 0);
      dl += w * (L.bandL[i] ?? 0);
    }
    h += dh * (1 - 0.85 * p);
    C *= (1 + dc * (1 - 0.6 * p)) * L.chromaScale;
    l += dl * (1 - 0.6 * p) * smoothstep(0.02, 0.08, C);
    if (C > L.knee) C = L.knee + (C - L.knee) / (1 + (C - L.knee) / L.range);
    a = C * Math.cos(h / DEG);
    b = C * Math.sin(h / DEG);
  }
  const ww = smoothstep(0.5, 1, l);
  const ws = 1 - smoothstep(0.1, 0.5, l);
  const wh = smoothstep(0.5, 0.9, l);
  a += L.warm[0] * ww + L.splitShadows[0] * ws + L.splitHighlights[0] * wh;
  b += L.warm[1] * ww + L.splitShadows[1] * ws + L.splitHighlights[1] * wh;
  const after = holdInGamut([l, a, b]);
  return fromLab([before[0] + (after[0] - before[0]) * amount, before[1] + (after[1] - before[1]) * amount, before[2] + (after[2] - before[2]) * amount]);
}

/** The ceiling a look keeps every sRGB channel under, so it never clips what the photo did not. */
const LOOK_CEILING = 0.99;

/**
 * A look's colour, desaturated towards its own luminance just enough that no sRGB channel passes LOOK_CEILING. Film
 * scans lose saturation in bright colours instead of clipping them; pixels already in range are left alone.
 */
export function holdInGamut(lab: Vec3): Vec3 {
  const c = fromLab(lab);
  const s = m3(M2020_TO_709, c[0], c[1], c[2]);
  const Y = 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
  const mx = Math.max(s[0], s[1], s[2]);
  if (mx <= LOOK_CEILING || Y >= LOOK_CEILING) return lab;
  const t = (LOOK_CEILING - Y) / (mx - Y);
  return oklab(m3(M709_TO_2020, Y + (s[0] - Y) * t, Y + (s[1] - Y) * t, Y + (s[2] - Y) * t));
}

/** White balance and exposure: what the halation map is made from. */
export function balance(c: Vec3, P: Params): Vec3 {
  const w = m3(P.wb, c[0], c[1], c[2]);
  return [w[0] * P.exposure, w[1] * P.exposure, w[2] * P.exposure];
}

/** White balance, exposure and dehaze: what the glows are made from. */
export function scene(c: Vec3, P: Params, t: number, air: Vec3): Vec3 {
  const w = balance(c, P);
  return P.dehaze !== 0 ? dehazePixel(w, t, air, P.dehaze) : w;
}

/**
 * Develop, first half: white balance, exposure, dehaze, the glows (bloom and halation, sampled at the pixel; none when
 * `glow` is null) and the legacy look. `hal` is the legacy halation map's value at the pixel, `t` the dehaze
 * transmission and `air` the airlight (unused when dehaze is off).
 */
export function developA(c: Vec3, P: Params, hal: number, t: number, air: Vec3, glow: GlowSample | null = null): Vec3 {
  let w = scene(c, P, t, air);
  if (glow) w = applyGlow(w, glow, P);
  return P.look ? applyLook(w, P.look, P.lookAmount, hal) : w;
}

function curveChannel(x: number, lut: Float32Array, ch: number): number {
  const e = linearToSrgb(Math.max(x, 0));
  const pos = Math.min(e, 1) * 4095;
  const i = Math.min(4094, Math.floor(pos));
  const f = pos - i;
  const v = (lut[i * 4 + ch] ?? 0) * (1 - f) + (lut[(i + 1) * 4 + ch] ?? 0) * f + Math.max(e - 1, 0);
  return srgbToLinear(v) + Math.min(x, 0);
}

/**
 * The grading wheels' weights at OkLab lightness L: shadows, midtones, highlights. The midtones' wheel peaks at the
 * pivot and fades to black and to white. The shadows' and highlights' wheels fade across the pivot over a width set by
 * the blending k (0 to 2): at 1 (Lightroom's default of 50) the shadows fade from black to the pivot and the highlights
 * from the pivot to white; below 1 the fades narrow towards a hard split at the pivot; above 1 each reaches past the
 * pivot until, at 2, both span the whole range and overlap fully. Lightroom does not publish its weighting; this keeps
 * the documented behaviour (more blending, more overlap; balance moves the split).
 */
export function gradeWeights(L: number, pivot: number, k: number): [number, number, number] {
  const s0 = pivot * Math.max(0, 1 - k);
  const s1 = Math.max(s0 + 0.02, pivot + (1 - pivot) * Math.max(0, k - 1));
  const h0 = pivot - pivot * Math.max(0, k - 1);
  const h1 = Math.max(h0 + 0.02, pivot + (1 - pivot) * Math.min(1, k));
  const wm = L < pivot ? smoothstep(0, pivot, L) : 1 - smoothstep(pivot, 1, L);
  return [1 - smoothstep(s0, s1, L), wm, smoothstep(h0, h1, L)];
}

/**
 * Black and white through the B&W mixer, as OkLab lightness: the colour's relative luminance, made lighter or darker by
 * the bands its hue falls in, in proportion to how colourful it is (a grey stays as it is).
 */
export function monoLightness(c: Vec3, mono: number[], C: number, h: number): number {
  let stops = 0;
  for (let i = 0; i < 8; i++) stops += bandWeight(h, i) * (mono[i] ?? 0);
  return cbrt(Math.max(lum(c), 0) * Math.pow(2, stops * smoothstep(0, 0.16, C)));
}

/** B&W conversion, vibrance, saturation, the eight-band mixer and the grading, in OkLCh. */
export function colorStage(c: Vec3, P: Params): Vec3 {
  const [L0, a0, b0] = oklab(c);
  let L = L0;
  let C = Math.hypot(a0, b0);
  let h = hueOf(a0, b0, C);
  if (P.mono) {
    L = monoLightness(c, P.mono, C, h);
    C = 0;
    h = 0;
  }
  const p = skinProtect(h);
  C *= 1 + P.vibrance * (1 - smoothstep(0, 0.2, C)) * (P.vibrance > 0 ? 1 - 0.5 * p : 1);
  C *= 1 + P.saturation;
  let dh = 0;
  let ds = 0;
  let dl = 0;
  for (let i = 0; i < 8; i++) {
    const w = bandWeight(h, i);
    dh += w * (P.mixerH[i] ?? 0);
    ds += w * (P.mixerS[i] ?? 0);
    dl += w * (P.mixerL[i] ?? 0);
  }
  h += dh;
  C = Math.max(0, C * (1 + ds));
  L += dl * 0.1 * smoothstep(0.01, 0.06, C);
  let a = C * Math.cos(h / DEG);
  let b = C * Math.sin(h / DEG);
  const [ws, wm, wh] = gradeWeights(L, P.gradePivot, P.gradeBlend);
  a += P.gradeShadows[0] * ws + P.gradeMidtones[0] * wm + P.gradeHighlights[0] * wh + P.gradeGlobal[0];
  b += P.gradeShadows[1] * ws + P.gradeMidtones[1] * wm + P.gradeHighlights[1] * wh + P.gradeGlobal[1];
  L += P.gradeLum[0] * ws + P.gradeLum[1] * wm + P.gradeLum[2] * wh + P.gradeLum[3];
  return fromLab([L, a, b]);
}

/** Whether colorStage changes anything; both paths skip it when it would not. */
export function colorStageOn(P: Params): boolean {
  const any = (xs: number[]) => xs.some((v) => v !== 0);
  return (
    P.mono !== null ||
    P.vibrance !== 0 ||
    P.saturation !== 0 ||
    any(P.mixerH) ||
    any(P.mixerS) ||
    any(P.mixerL) ||
    any([...P.gradeShadows, ...P.gradeMidtones, ...P.gradeHighlights, ...P.gradeGlobal, ...P.gradeLum])
  );
}

/**
 * Develop, second half. `lPre` is the log luminance after developA, `blurred` its small blur (texture), and
 * (aT, bT) and (aC, bC) the guided filter's coefficients for the tone base and the clarity base at this pixel.
 */
export function developB(c: Vec3, lPre: number, blurred: number, aT: number, bT: number, aC: number, bC: number, P: Params, colorOn: boolean): Vec3 {
  const base = aT * lPre + bT;
  const detail = lPre - base;
  const u = base - MID;
  const bn = base + P.highlights * 1.2 * smoothstep(-0.5, 2.5, u) + P.shadows * 1.2 * (1 - smoothstep(-5, 0.5, u));
  let l1 = bn + detail;
  const u1 = l1 - MID;
  l1 += P.whites * 0.8 * smoothstep(0.5, 3, u1) + P.blacks * (1 - smoothstep(-7, -2, u1));
  const u2 = l1 - MID;
  l1 = MID + u2 + (P.contrast * 0.5 * u2) / (1 + (u2 * u2) / 9);
  const k = Math.pow(2, l1 - lPre);
  let col: Vec3 = [c[0] * k, c[1] * k, c[2] * k];
  if (P.curve) col = [curveChannel(col[0], P.curve, 0), curveChannel(col[1], P.curve, 1), curveChannel(col[2], P.curve, 2)];
  if (colorOn) col = colorStage(col, P);
  if (P.clarity !== 0 || P.texture !== 0) {
    const u3 = logLuma(col) - MID;
    const dc = lPre - (aC * lPre + bC);
    const d = Math.pow(2, P.clarity * 0.8 * dc * Math.exp(-(u3 * u3) / 8) + P.texture * 0.6 * (lPre - blurred));
    col = [col[0] * d, col[1] * d, col[2] * d];
  }
  return col;
}

// --- Finishing: vignette, grain, output ----------------------------------------------------------------------------

/** Chris Wellons' lowbias32: a 32-bit integer hash that GLSL ES 3 computes bit for bit the same. */
export function hash32(x: number): number {
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x = (x ^ (x >>> 15)) >>> 0;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/** A uniform value in [0, 1) for a lattice point and a seed. */
export function hashFloat(x: number, y: number, seed: number): number {
  return (hash32((x + hash32((y + seed) >>> 0)) >>> 0) >>> 8) / 16777216;
}

function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const v00 = hashFloat(ix, iy, seed);
  const v10 = hashFloat(ix + 1, iy, seed);
  const v01 = hashFloat(ix, iy + 1, seed);
  const v11 = hashFloat(ix + 1, iy + 1, seed);
  const top = v00 + (v10 - v00) * ux;
  const bottom = v01 + (v11 - v01) * ux;
  return (top + (bottom - top) * uy) * 2 - 1;
}

/** The seeds of the three channels' own grain (xor-ed into the photo's seed). */
export const GRAIN_SALT: Vec3 = [0x68e31da4, 0xb5297a4d, 0x1b56c4e9];

/** Pixels per grain cell up to which grain strength falls in proportion (see grainScale). */
export const GRAIN_KNEE = 0.4;

/**
 * Grain strength at an output of `perCell` pixels per grain cell, relative to a full-size photo's. Grain is drawn by
 * point-sampling its noise at each pixel, but a pixel that spans several grains shows their mean, as the screen does
 * when it shrinks a full-size photo to fit: measured on the noise, the mean's spread is about the cell share for small
 * pixels and reaches full strength near three pixels per cell. So the screen proxy (about one pixel per cell at grain
 * size 25) shows the grain the saved photo shows at the same viewing size, not the stronger grain of a point sample.
 */
export function grainScale(perCell: number): number {
  return perCell <= GRAIN_KNEE ? perCell : 1 - (1 - GRAIN_KNEE) * Math.exp(-(perCell - GRAIN_KNEE) / (1 - GRAIN_KNEE));
}

/** Vignette and grain at output pixel (x, y) of an output outW × outH. */
export function finish(c: Vec3, x: number, y: number, outW: number, outH: number, P: Params): Vec3 {
  let col = c;
  const long = Math.max(outW, outH);
  if (P.vignette !== 0) {
    const ax = outW / long;
    const ay = outH / long;
    const dx = ((x + 0.5) / outW - 0.5) * 2 * ax;
    const dy = ((y + 0.5) / outH - 0.5) * 2 * ay;
    const d = Math.sqrt(dx * dx + dy * dy) / Math.sqrt(ax * ax + ay * ay);
    const k = Math.pow(2, P.vignette * 2 * smoothstep(0.35, 1, d));
    col = [col[0] * k, col[1] * k, col[2] * k];
  }
  if (P.grainAmount > 0) {
    const qx = ((x + 0.5) / long) * P.grainCells;
    const qy = ((y + 0.5) / long) * P.grainCells;
    const fine = 0.6 * P.grainRoughness;
    const n = (1 - fine) * valueNoise(qx, qy, P.seed) + fine * valueNoise(qx * 2.07 + 13.1, qy * 2.07 + 7.3, (P.seed ^ 0x9e3779b9) >>> 0);
    const amp = P.grainAmount * grainScale(long / P.grainCells);
    const lg = cbrt(Math.max(lum(col), 0));
    const w = 0.2 + 0.8 * clamp01(4 * lg * (1 - lg));
    if (P.grainColor > 0) {
      // Colour film: each dye layer has grain of its own, mixed with the shared grain.
      const g = P.grainColor;
      const k = (salt: number) => 1 + amp * ((1 - g) * n + g * valueNoise(qx + 31.7, qy + 17.3, (P.seed ^ salt) >>> 0)) * w;
      col = [col[0] * k(GRAIN_SALT[0]), col[1] * k(GRAIN_SALT[1]), col[2] * k(GRAIN_SALT[2])];
    } else {
      const k = 1 + amp * n * w;
      col = [col[0] * k, col[1] * k, col[2] * k];
    }
  }
  return col;
}

const CLIP_HIGH: Vec3 = [255, 64, 64];
const CLIP_LOW: Vec3 = [64, 128, 255];

/** Gamut maps a linear Rec.2020 pixel to the picture's space (sRGB unless told otherwise), encodes it to 8 bits with a triangular dither, and marks clipping when asked. */
export function encode(c: Vec3, x: number, y: number, clipping: boolean, space: SpaceMatrices = SPACES.srgb): Vec3 {
  let [r, g, b] = m3(space.fromWork, c[0], c[1], c[2]);
  const Y = space.luma[0] * r + space.luma[1] * g + space.luma[2] * b;
  const mn = Math.min(r, g, b);
  if (mn < 0) {
    if (Y <= 0) {
      r = 0;
      g = 0;
      b = 0;
    } else {
      const t = Y / (Y - mn);
      r = Y + (r - Y) * t;
      g = Y + (g - Y) * t;
      b = Y + (b - Y) * t;
    }
  }
  const mx = Math.max(r, g, b);
  if (clipping && mx >= 1) return CLIP_HIGH;
  if (clipping && mx <= 0.5 / 255 / 12.92) return CLIP_LOW;
  const dither = (hashFloat(x, y, 0x51ed27) + hashFloat(x, y, 0xa3c59ac3) - 1) * 0.5;
  const q = (v: number) => Math.min(255, Math.max(0, Math.floor(linearToSrgb(clamp01(v)) * 255 + dither + 0.5)));
  return [q(r), q(g), q(b)];
}
