/**
 * @file masks.ts
 * @description The local adjustment stack, CPU reference. The recipe's masks are packed into one float table (the same numbers the GPU reads as an RGBA32F texture): per mask its amount, inversion and adjustments (with the temperature and tint already a matrix), per component its kind, operation and shape in source pixels. `localStage` evaluates every mask at a pixel (gradients, brush coverage, luminance and colour ranges, combined by add, subtract and intersect, each one invertible) and applies its exposure, contrast, highlights, shadows, temperature, tint, saturation and clarity, scaled by the mask's value.
 *
 * glslLocal.ts is the same code in GLSL (the LOCAL pass); change both together.
 * Used by: cpuRender.ts, gpuRender.ts (the table), glslLocal.ts (the layout and the overlay colour).
 */
import { whiteBalanceMatrix, type Vec3 } from './color';
import { brushLayers, type Mask, type MaskComponent } from './local';
import { fromLab, logLuma, MID, oklab, smoothstep } from './pixel';

/** Texels (four floats) per mask header and per component. */
export const MASK_TEXELS = 6;
export const COMPONENT_TEXELS = 3;

export const KIND_CODE: Record<MaskComponent['kind'], number> = { linear: 1, radial: 2, brush: 3, luminance: 4, color: 5 };
const OP_CODE = { add: 0, subtract: 1, intersect: 2 } as const;

/** The overlay colour that shows where a mask applies (linear Rec.2020, a warm red), and its opacity at full mask. */
export const OVERLAY: Vec3 = [0.62, 0.1, 0.07];
export const OVERLAY_ALPHA = 0.6;

export interface MaskTable {
  data: Float32Array;
  /** Texels in the table, and how many masks it starts with. */
  texels: number;
  count: number;
}

/** The colour range's tolerance in OkLab units for its 0–100 slider, and the luminance range's edge. */
const colorTolerance = (range: number) => 0.02 + (range / 100) * 0.25;
const lumaSmooth = (smooth: number) => Math.max(0.005, (smooth / 100) * 0.3);

/** The masks of a recipe as the table both renderers read, for a source of W × H pixels. */
export function maskTable(masks: Mask[], W: number, H: number): MaskTable {
  // Every mask keeps its index (the overlay names a mask by it), even one at amount 0.
  const live = masks;
  const layers = brushLayers(masks);
  const long = Math.max(W, H);
  const comps = live.reduce((s, m) => s + m.components.length, 0);
  const texels = Math.max(1, live.length * MASK_TEXELS + comps * COMPONENT_TEXELS);
  const data = new Float32Array(texels * 4);
  let next = live.length * MASK_TEXELS;
  live.forEach((m, i) => {
    const at = i * MASK_TEXELS * 4;
    const a = m.adjust;
    const wb = whiteBalanceMatrix(a.temp, a.tint);
    data.set([m.components.length, m.invert ? 1 : 0, m.amount / 100, next], at);
    data.set([a.exposure, a.contrast / 100, a.highlights / 100, a.shadows / 100], at + 4);
    data.set([a.saturation / 100, a.clarity / 100, a.temp !== 0 || a.tint !== 0 ? 1 : 0, 0], at + 8);
    for (let row = 0; row < 3; row++) data.set([wb[row * 3] ?? 0, wb[row * 3 + 1] ?? 0, wb[row * 3 + 2] ?? 0, 0], at + 12 + row * 4);
    for (const c of m.components) {
      const ct = next * 4;
      data.set([KIND_CODE[c.kind], OP_CODE[c.op], c.invert ? 1 : 0, layers.get(c) ?? -1], ct);
      if (c.kind === 'linear') data.set([c.x1 * W, c.y1 * H, c.x2 * W, c.y2 * H], ct + 4);
      else if (c.kind === 'radial') {
        const rad = (c.angle * Math.PI) / 180;
        data.set([c.cx * W, c.cy * H, Math.max(0.5, c.rx * long), Math.max(0.5, c.ry * long)], ct + 4);
        data.set([Math.cos(rad), Math.sin(rad), Math.max(0.01, c.feather / 100), 0], ct + 8);
      } else if (c.kind === 'luminance') data.set([c.lo / 100, c.hi / 100, lumaSmooth(c.smooth), 0], ct + 4);
      else if (c.kind === 'color') data.set([c.l, c.a, c.b, colorTolerance(c.range)], ct + 4);
      next += COMPONENT_TEXELS;
    }
  });
  return { data, texels, count: live.length };
}

/** Reads the brush layer at the pixel; −1 means none. */
export type BrushAt = (layer: number) => number;

/** The value (0 to 1) of one component at source pixel centre (sx, sy), with the pixel's OkLab colour for the ranges. */
function componentValue(t: Float32Array, ct: number, sx: number, sy: number, lab: Vec3, brush: BrushAt): number {
  const kind = t[ct] ?? 0;
  const p = (k: number) => t[ct + 4 + k] ?? 0;
  let v = 0;
  if (kind === 1) {
    const dx = p(2) - p(0);
    const dy = p(3) - p(1);
    const len = Math.max(dx * dx + dy * dy, 1e-6);
    v = 1 - smoothstep(0, 1, ((sx - p(0)) * dx + (sy - p(1)) * dy) / len);
  } else if (kind === 2) {
    const ux = sx - p(0);
    const uy = sy - p(1);
    const X = (ux * p(4) + uy * p(5)) / p(2);
    const Y = (-ux * p(5) + uy * p(4)) / p(3);
    v = 1 - smoothstep(1 - p(6), 1, Math.sqrt(X * X + Y * Y));
  } else if (kind === 3) v = brush(t[ct + 3] ?? -1);
  else if (kind === 4) v = smoothstep(p(0) - p(2), p(0), lab[0]) * (1 - smoothstep(p(1), p(1) + p(2), lab[0]));
  else if (kind === 5) {
    const d = Math.sqrt((lab[1] - p(1)) ** 2 + (lab[2] - p(2)) ** 2 + (0.5 * (lab[0] - p(0))) ** 2);
    v = 1 - smoothstep(p(3) * 0.5, p(3), d);
  }
  return (t[ct + 2] ?? 0) > 0.5 ? 1 - v : v;
}

/** Mask `i`'s weight (its value times its amount) at a pixel. */
export function maskWeight(t: Float32Array, i: number, sx: number, sy: number, lab: Vec3, brush: BrushAt): number {
  const h = i * MASK_TEXELS * 4;
  const n = t[h] ?? 0;
  const start = t[h + 3] ?? 0;
  let m = 0;
  for (let j = 0; j < n; j++) {
    const ct = (start + j * COMPONENT_TEXELS) * 4;
    const v = componentValue(t, ct, sx, sy, lab, brush);
    const op = t[ct + 1] ?? 0;
    if (j === 0 || op === 0) m = j === 0 ? v : Math.max(m, v);
    else if (op === 1) m *= 1 - v;
    else m *= v;
  }
  if ((t[h + 1] ?? 0) > 0.5) m = 1 - m;
  return m * (t[h + 2] ?? 0);
}

/**
 * The masks at one pixel of the developed footprint: `c` the colour after develop B, `lPre` its log luminance before
 * tone, (aT, bT) and (aC, bC) the tone and clarity bases' coefficients, `overlay` the mask to show (−1 for none).
 */
export function localStage(c: Vec3, lPre: number, aT: number, bT: number, aC: number, bC: number, sx: number, sy: number, table: MaskTable, brush: BrushAt, overlay: number): Vec3 {
  const t = table.data;
  const lab = oklab(c);
  let col: Vec3 = c;
  let shown = 0;
  for (let i = 0; i < table.count; i++) {
    const w = maskWeight(t, i, sx, sy, lab, brush);
    if (i === overlay) shown = w;
    if (w <= 0) continue;
    const h = i * MASK_TEXELS * 4;
    const at = (k: number) => t[h + k] ?? 0;
    if (at(10) > 0.5) {
      const m = (row: number, k: number) => at(12 + row * 4 + k);
      const r = m(0, 0) * col[0] + m(0, 1) * col[1] + m(0, 2) * col[2];
      const g = m(1, 0) * col[0] + m(1, 1) * col[1] + m(1, 2) * col[2];
      const b = m(2, 0) * col[0] + m(2, 1) * col[1] + m(2, 2) * col[2];
      col = [col[0] + (r - col[0]) * w, col[1] + (g - col[1]) * w, col[2] + (b - col[2]) * w];
    }
    const l = logLuma(col) + at(4) * w;
    const u = aT * lPre + bT + (l - lPre) - MID;
    let dl = at(4) * w + w * (at(6) * 1.2 * smoothstep(-0.5, 2.5, u) + at(7) * 1.2 * (1 - smoothstep(-5, 0.5, u)));
    const u2 = l - MID;
    dl += (w * at(5) * 0.5 * u2) / (1 + (u2 * u2) / 9);
    dl += w * at(9) * 0.8 * (lPre - (aC * lPre + bC)) * Math.exp(-(u2 * u2) / 8);
    const k = Math.pow(2, dl);
    col = [col[0] * k, col[1] * k, col[2] * k];
    if (at(8) !== 0) {
      const s = Math.max(0, 1 + at(8) * w);
      const lab2 = oklab(col);
      col = fromLab([lab2[0], lab2[1] * s, lab2[2] * s]);
    }
  }
  if (shown > 0) {
    const a = OVERLAY_ALPHA * shown;
    col = [col[0] + (OVERLAY[0] - col[0]) * a, col[1] + (OVERLAY[1] - col[1]) * a, col[2] + (OVERLAY[2] - col[2]) * a];
  }
  return col;
}
