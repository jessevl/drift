/**
 * @file guardrails.ts
 * @description The measurements every film look is checked by at 100% on the fixtures: skin ΔE2000 and skin hue change, newly clipped pixels, mean chroma change, the largest hue band rotation, and the largest chroma (neutrality of black and white). The general limits (skin ΔE 6, skin hue 5°, 0.2% clipped, chroma ±15%, band 10°, black and white within chroma 3) hold the legacy looks and, doubled, mark which of today's looks are bold (Vivid); the creative looks also keep skin natural (SKIN_NATURAL: no pink, green or orange skin); today's looks are faithful to their presets, so each is held to its own measured limits (lookLimits.json) instead, which catch any change in how it renders. CIEDE2000 (Sharma, Wu and Dalal's formulation) on CIELAB D65 from the 8-bit sRGB output.
 * Used by: the looks guardrail test and `make looks-sheet`; meanDeltaE also by the retired looks' test.
 */
import { analysisImage, computeMaps } from './analysis';
import { renderCpu, type Rgba8 } from './cpuRender';
import { SKIN_RECT } from './fixtures';
import { frameOf } from './geometry';
import { paramsOf } from './params';
import { srgbToLinear } from './color';
import { defaultRecipe, type Recipe } from './recipe';
import { applyLook, lookById } from './looks';
import { BAND_CENTERS, bandWeight } from './pixel';

type Lab = [number, number, number];

const WHITE: [number, number, number] = [0.95047, 1, 1.08883];

/** An 8-bit sRGB pixel as CIELAB (D65). */
export function srgbToLab(r: number, g: number, b: number): Lab {
  const R = srgbToLinear(r / 255);
  const G = srgbToLinear(g / 255);
  const B = srgbToLinear(b / 255);
  const xyz = [0.4124564 * R + 0.3575761 * G + 0.1804375 * B, 0.2126729 * R + 0.7151522 * G + 0.072175 * B, 0.0193339 * R + 0.119192 * G + 0.9503041 * B];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = xyz.map((v, i) => f(v / (WHITE[i] ?? 1))) as [number, number, number];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** CIEDE2000 colour difference. */
export function deltaE2000(a: Lab, b: Lab): number {
  const [L1, a1, b1] = a;
  const [L2, a2, b2] = b;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const h = (x: number, y: number) => (x === 0 && y === 0 ? 0 : (deg(Math.atan2(y, x)) + 360) % 360);
  const h1p = h(a1p, b1);
  const h2p = h(a2p, b2);
  const dL = L2 - L1;
  const dC = C2p - C1p;
  let dh = 0;
  if (C1p * C2p !== 0) {
    dh = h2p - h1p;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dh / 2));
  const Lm = (L1 + L2) / 2;
  const Cpm = (C1p + C2p) / 2;
  let hm = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hm = (h1p + h2p) / 2;
    else hm = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
  }
  const T = 1 - 0.17 * Math.cos(rad(hm - 30)) + 0.24 * Math.cos(rad(2 * hm)) + 0.32 * Math.cos(rad(3 * hm + 6)) - 0.2 * Math.cos(rad(4 * hm - 63));
  const dTheta = 30 * Math.exp(-(((hm - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2);
  const Sc = 1 + 0.045 * Cpm;
  const Sh = 1 + 0.015 * Cpm * T;
  const Rt = -Math.sin(rad(2 * dTheta)) * Rc;
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh));
}

/** The general guardrail limits. */
export const LIMITS = { skinDeltaE: 6, skinHue: 5, clipped: 0.002, chroma: 0.15, bandRotation: 10, monoChroma: 3 };

/**
 * Natural skin for the creative looks, whose own limits may be wide: the skin patch's mean stays between these CIELAB
 * hues (below is pink to magenta, above yellow to green; the fixtures' skin is 55° to 63°) and at most this much more
 * saturated (above, skin turns orange). Muting skin is allowed: below `mutedBelow` of its saturation, skin is near
 * grey and its hue says nothing.
 */
export const SKIN_NATURAL = { hueMin: 30, hueMax: 75, saturationMax: 1.5, mutedBelow: 0.5 };

/** A look's own limits: what it measured on the fixtures, plus a small margin. */
export interface LookLimits {
  skinDeltaE: number;
  skinHue: number;
  clipped: number;
  chromaMin: number;
  chromaMax: number;
  bandRotation: number;
  maxChroma: number;
  /** At least twice the general limits on skin change, band rotation or added chroma: labelled Vivid in the picker. */
  vivid: boolean;
}

export interface LookChecks {
  /** Mean ΔE2000 over the skin patch, and the hue change of its mean colour in degrees. */
  skinDeltaE: number;
  skinHue: number;
  /** Fraction of pixels clipped after the look that were not before. */
  clipped: number;
  /** Relative change of the mean CIELAB chroma. */
  chroma: number;
  /** The largest mean hue rotation of a band, in degrees. */
  bandRotation: number;
  /** The largest CIELAB chroma of the output (black-and-white looks must stay neutral). */
  maxChroma: number;
  /**
   * The skin patch's mean colour after the look: its CIELAB hue in degrees, and its saturation (chroma over lightness,
   * so a brighter skin is not counted as a more colourful one) over the saturation before.
   */
  skinHueAfter: number;
  skinSaturationRatio: number;
}

/** The recipe of a look at 100% on an untouched photo, its grain on or off: today's looks write their values, a legacy one is named. */
export function lookRecipe(lookId: string | null, grain: boolean): Recipe {
  const look = lookById(lookId);
  if (look) {
    const r = applyLook(defaultRecipe(), look, 1);
    return grain ? r : { ...r, effects: { ...r.effects, grain: 0 } };
  }
  return { ...defaultRecipe(), look: lookId ? { id: lookId, amount: 1, grain } : null };
}

/** Renders a picture with a look at 100% (grain as asked) on the CPU reference. */
export function renderLook(src: Rgba8, lookId: string | null, grain = false): Uint8ClampedArray {
  const r = lookRecipe(lookId, grain);
  const P = paramsOf(r, 99);
  const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
  return renderCpu(src, frameOf(r.geometry, src.w, src.h), maps, P);
}

/** Mean CIEDE2000 between two 8-bit RGBA renders of the same picture: how far apart two looks are on it. */
export function meanDeltaE(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i + 3 < a.length; i += 4) {
    sum += deltaE2000(srgbToLab(a[i] ?? 0, a[i + 1] ?? 0, a[i + 2] ?? 0), srgbToLab(b[i] ?? 0, b[i + 1] ?? 0, b[i + 2] ?? 0));
    n++;
  }
  return n ? sum / n : 0;
}

const clippedAt = (p: ArrayLike<number>, i: number) => {
  const r = p[i] ?? 0;
  const g = p[i + 1] ?? 0;
  const b = p[i + 2] ?? 0;
  return Math.max(r, g, b) >= 255 || Math.max(r, g, b) <= 0;
};

const hueDiff = (a: number, b: number) => ((b - a + 540) % 360) - 180;

/** Measures a look on one fixture against the untouched render. `skin` says whether the fixture has the skin patch. */
export function checkLook(src: Rgba8, lookId: string, skin: boolean): LookChecks {
  const before = renderLook(src, null);
  const after = renderLook(src, lookId, true);
  const afterClean = renderLook(src, lookId, false);
  const n = src.w * src.h;
  let clipped = 0;
  let chromaBefore = 0;
  let chromaAfter = 0;
  let maxChroma = 0;
  let skinDE = 0;
  let skinCount = 0;
  const skinMean: [Lab, Lab] = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  const bandSum = new Float64Array(8);
  const bandWeightSum = new Float64Array(8);
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const i = (y * src.w + x) * 4;
      if (clippedAt(after, i) && !clippedAt(before, i)) clipped++;
      const lb = srgbToLab(before[i] ?? 0, before[i + 1] ?? 0, before[i + 2] ?? 0);
      const la = srgbToLab(afterClean[i] ?? 0, afterClean[i + 1] ?? 0, afterClean[i + 2] ?? 0);
      const cb = Math.hypot(lb[1], lb[2]);
      const ca = Math.hypot(la[1], la[2]);
      chromaBefore += cb;
      chromaAfter += ca;
      maxChroma = Math.max(maxChroma, ca);
      if (cb > 12 && ca > 4) {
        const hb = (deg(Math.atan2(lb[2], lb[1])) + 360) % 360;
        const ha = (deg(Math.atan2(la[2], la[1])) + 360) % 360;
        for (let k = 0; k < 8; k++) {
          const w = bandWeight(hb, k);
          bandSum[k] = (bandSum[k] ?? 0) + w * hueDiff(hb, ha);
          bandWeightSum[k] = (bandWeightSum[k] ?? 0) + w;
        }
      }
      const fx = (x + 0.5) / src.w;
      const fy = (y + 0.5) / src.h;
      if (skin && fx >= SKIN_RECT.x && fx < SKIN_RECT.x + SKIN_RECT.w && fy >= SKIN_RECT.y && fy < SKIN_RECT.y + SKIN_RECT.h) {
        skinDE += deltaE2000(lb, la);
        skinCount++;
        for (let c = 0; c < 3; c++) {
          skinMean[0][c] = (skinMean[0][c] ?? 0) + (lb[c] ?? 0);
          skinMean[1][c] = (skinMean[1][c] ?? 0) + (la[c] ?? 0);
        }
      }
    }
  }
  let bandRotation = 0;
  for (let k = 0; k < BAND_CENTERS.length; k++) if ((bandWeightSum[k] ?? 0) > 4) bandRotation = Math.max(bandRotation, Math.abs((bandSum[k] ?? 0) / (bandWeightSum[k] ?? 1)));
  const hueOf = (lab: Lab) => (deg(Math.atan2(lab[2], lab[1])) + 360) % 360;
  const satOf = (lab: Lab) => Math.hypot(lab[1], lab[2]) / Math.max(1, lab[0]);
  return {
    skinHueAfter: skinCount ? hueOf(skinMean[1]) : 0,
    skinSaturationRatio: skinCount && satOf(skinMean[0]) > 0 ? satOf(skinMean[1]) / satOf(skinMean[0]) : 1,
    skinDeltaE: skinCount ? skinDE / skinCount : 0,
    skinHue: skinCount ? Math.abs(hueDiff(hueOf(skinMean[0]), hueOf(skinMean[1]))) : 0,
    clipped: clipped / n,
    chroma: chromaBefore > 0 ? chromaAfter / chromaBefore - 1 : 0,
    bandRotation,
    maxChroma,
  };
}

const up = (v: number, step: number) => Math.ceil(v / step) * step;

/**
 * A look's own limits from its measurements on every fixture: the worst of each, with a small margin. Only film looks
 * can be labelled Vivid: a creative look is a style by definition, and its skin is held to SKIN_NATURAL instead.
 */
export function limitsOf(measured: { checks: LookChecks; skin: boolean }[], mono: boolean, creative = false): LookLimits {
  const worst = (f: (c: LookChecks) => number, of = measured) => Math.max(0, ...of.map((m) => f(m.checks)));
  const skinned = measured.filter((m) => m.skin);
  const chroma = measured.map((m) => m.checks.chroma);
  const l: LookLimits = {
    skinDeltaE: up(worst((c) => c.skinDeltaE, skinned) + 0.3, 0.1),
    skinHue: up(worst((c) => c.skinHue, skinned) + 0.5, 0.1),
    clipped: up(worst((c) => c.clipped) + 0.0005, 0.0001),
    chromaMin: -up(-Math.min(...chroma) + 0.02, 0.01),
    chromaMax: up(Math.max(...chroma) + 0.02, 0.01),
    bandRotation: up(worst((c) => c.bandRotation) + 0.5, 0.1),
    maxChroma: up(worst((c) => c.maxChroma) + 0.5, 0.1),
    vivid: false,
  };
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  for (const k of ['skinDeltaE', 'skinHue', 'clipped', 'chromaMin', 'chromaMax', 'bandRotation', 'maxChroma'] as const) l[k] = round(l[k]);
  // Bold means twice the general limits: skin moved that far, bands turned that far, or colour that much stronger
  // (a muted look is not bold however far it goes).
  l.vivid = !mono && !creative && (worst((c) => c.skinDeltaE, skinned) > 2 * LIMITS.skinDeltaE || Math.max(...chroma) > 2 * LIMITS.chroma || worst((c) => c.bandRotation) > 2 * LIMITS.bandRotation);
  return l;
}

/** The checks a measurement fails against a look's own limits (empty when it passes). */
export function failedLimits(c: LookChecks, l: LookLimits, skin: boolean): string[] {
  const out: string[] = [];
  if (skin && c.skinDeltaE > l.skinDeltaE) out.push('skinDeltaE');
  if (skin && c.skinHue > l.skinHue) out.push('skinHue');
  if (c.clipped > l.clipped) out.push('clipped');
  if (c.chroma < l.chromaMin || c.chroma > l.chromaMax) out.push('chroma');
  if (c.bandRotation > l.bandRotation) out.push('bandRotation');
  if (c.maxChroma > l.maxChroma) out.push('maxChroma');
  return out;
}
