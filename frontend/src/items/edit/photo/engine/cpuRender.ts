/**
 * @file cpuRender.ts
 * @description The whole pipeline on the CPU, for one output tile or the whole picture: the reference the WebGL passes are tested against, and the fallback for devices without float render targets (in the render worker). It follows the GPU's pass structure exactly: heal and clone on the source, develop A, the texture blur, develop B and the masks on the tile's source footprint, then resampling, vignette and grain, then output sharpening and encoding.
 * Used by: the render worker, the parity and guardrail tests, `make looks-sheet`.
 */
import type { Vec3 } from './color';
import { sampleMap, type Maps } from './analysis';
import { rasterizeBrushes } from './brush';
import { mapPoint, type Frame } from './geometry';
import { healCpu, spotsPx } from './heal';
import { localStage, maskTable } from './masks';
import { GlowGridBuilder, glowMaps, sampleGlow, type GlowMaps } from './glow';
import { colorStageOn, decode, developA, developB, encode, finish, logLuma, scene } from './pixel';
import type { Params } from './params';

/** An 8-bit RGBA picture: the render's source (the screen proxy or the full-size original). */
export interface Rgba8 {
  w: number;
  h: number;
  data: Uint8ClampedArray | Uint8Array;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The texture blur's sigma as a fraction of the source's long edge, and the largest kernel radius the GPU pass takes. */
const TEXTURE_SIGMA = 0.0015;
export const MAX_BLUR_RADIUS = 64;

/** One side of a normalised Gaussian kernel (weight 0 is the centre), in float32 so both paths use the same weights. */
export function gaussianKernel(sourceLongEdge: number): Float32Array {
  const sigma = Math.max(0.5, Math.min(MAX_BLUR_RADIUS / 3, sourceLongEdge * TEXTURE_SIGMA));
  const radius = Math.min(MAX_BLUR_RADIUS, Math.ceil(sigma * 3));
  const k = new Float64Array(radius + 1);
  let sum = 0;
  for (let i = 0; i <= radius; i++) {
    k[i] = Math.exp(-(i * i) / (2 * sigma * sigma));
    sum += (k[i] ?? 0) * (i === 0 ? 1 : 2);
  }
  return Float32Array.from(k, (v) => v / sum);
}

/** Pixels of margin a tile's source footprint needs beyond the mapped corners. */
export function footprintMargin(kernel: Float32Array): number {
  return kernel.length + 2;
}

/** The source rectangle an output rectangle reads from, with margin, inside the source. */
export function footprint(frame: Frame, out: Rect, srcW: number, srcH: number, margin: number): Rect {
  const pts = [
    mapPoint(frame, out.x, out.y),
    mapPoint(frame, out.x + out.w, out.y),
    mapPoint(frame, out.x, out.y + out.h),
    mapPoint(frame, out.x + out.w, out.y + out.h),
  ];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - margin);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - margin);
  const x1 = Math.min(srcW, Math.ceil(Math.max(...xs)) + margin);
  const y1 = Math.min(srcH, Math.ceil(Math.max(...ys)) + margin);
  // A crop that lies entirely outside the picture still reads its nearest edge.
  const cx0 = Math.min(x0, srcW - 1);
  const cy0 = Math.min(y0, srcH - 1);
  return { x: cx0, y: cy0, w: Math.max(1, x1 - cx0), h: Math.max(1, y1 - cy0) };
}

/** The output rectangle grown by one pixel (the sharpening's reach), inside the output. */
export function grow(out: Rect, outW: number, outH: number): Rect {
  const x = Math.max(0, out.x - 1);
  const y = Math.max(0, out.y - 1);
  return { x, y, w: Math.min(outW, out.x + out.w + 1) - x, h: Math.min(outH, out.y + out.h + 1) - y };
}

/** Whether a render needs the glows (halation or bloom). */
export const glowOn = (P: Params): boolean => P.halation !== null || P.bloom !== null;

/**
 * The scene-linear pixel the glows are made from at source pixel (x, y) of an 8-bit RGBA band whose first row is y0:
 * decoded, white balanced, exposed and dehazed.
 */
export function scenePixel(rgba: ArrayLike<number>, W: number, H: number, y0: number, maps: Maps, P: Params): (x: number, y: number) => Vec3 {
  return (x, y) => {
    const i = ((y - y0) * W + x) * 4;
    const t = P.dehaze !== 0 ? sampleMap(maps.dehaze, maps.w, maps.h, 1, 0, x, y, W, H) : 1;
    return scene(decode(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0, P.space.toWork), P, t, maps.air);
  };
}

/** The blurred glows of a whole (healed) source. */
export function glowOfSource(src: Rgba8, maps: Maps, P: Params): GlowMaps {
  const b = new GlowGridBuilder(src.w, src.h, P);
  b.add(0, src.h, scenePixel(src.data, src.w, src.h, 0, maps, P));
  return glowMaps(b.done(), P, src.w, src.h);
}

/** The developed source footprint: linear RGB after develop B and the masks, three floats per pixel. */
function develop(src: Rgba8, fp: Rect, maps: Maps, P: Params, kernel: Float32Array, overlay: number, glow: GlowMaps | null): Float32Array {
  const n = fp.w * fp.h;
  const a = new Float32Array(n * 3);
  const l = new Float32Array(n);
  for (let y = 0; y < fp.h; y++) {
    for (let x = 0; x < fp.w; x++) {
      const sx = fp.x + x;
      const sy = fp.y + y;
      const s = (sy * src.w + sx) * 4;
      const hal = P.look?.halation ? sampleMap(maps.halation, maps.w, maps.h, 1, 0, sx, sy, src.w, src.h) : 0;
      const t = P.dehaze !== 0 ? sampleMap(maps.dehaze, maps.w, maps.h, 1, 0, sx, sy, src.w, src.h) : 1;
      const c = developA(decode(src.data[s] ?? 0, src.data[s + 1] ?? 0, src.data[s + 2] ?? 0, P.space.toWork), P, hal, t, maps.air, glow ? sampleGlow(glow, sx, sy) : null);
      const i = y * fp.w + x;
      a[i * 3] = c[0];
      a[i * 3 + 1] = c[1];
      a[i * 3 + 2] = c[2];
      l[i] = logLuma(c);
    }
  }
  let blurred = l;
  if (P.texture !== 0) {
    const r = kernel.length - 1;
    const tmp = new Float32Array(n);
    blurred = new Float32Array(n);
    for (let y = 0; y < fp.h; y++)
      for (let x = 0; x < fp.w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += (kernel[Math.abs(k)] ?? 0) * (l[y * fp.w + Math.min(fp.w - 1, Math.max(0, x + k))] ?? 0);
        tmp[y * fp.w + x] = s;
      }
    for (let y = 0; y < fp.h; y++)
      for (let x = 0; x < fp.w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += (kernel[Math.abs(k)] ?? 0) * (tmp[Math.min(fp.h - 1, Math.max(0, y + k)) * fp.w + x] ?? 0);
        blurred[y * fp.w + x] = s;
      }
  }
  const colorOn = colorStageOn(P);
  const table = maskTable(P.masks, src.w, src.h);
  const brush = table.count > 0 ? rasterizeBrushes(P.masks, fp, src.w, src.h) : null;
  const out = new Float32Array(n * 3);
  for (let y = 0; y < fp.h; y++) {
    for (let x = 0; x < fp.w; x++) {
      const i = y * fp.w + x;
      const sx = fp.x + x;
      const sy = fp.y + y;
      const m = (ch: number) => sampleMap(maps.coeffs, maps.w, maps.h, 4, ch, sx, sy, src.w, src.h);
      let c = developB([a[i * 3] ?? 0, a[i * 3 + 1] ?? 0, a[i * 3 + 2] ?? 0], l[i] ?? 0, blurred[i] ?? 0, m(0), m(1), m(2), m(3), P, colorOn);
      if (table.count > 0) {
        const at = (layer: number) => (layer < 0 || !brush ? 0 : (brush.planes[layer >> 2]?.[i * 4 + (layer & 3)] ?? 0) / 255);
        c = localStage(c, l[i] ?? 0, m(0), m(1), m(2), m(3), sx + 0.5, sy + 0.5, table, at, overlay);
      }
      out[i * 3] = c[0];
      out[i * 3 + 1] = c[1];
      out[i * 3 + 2] = c[2];
    }
  }
  return out;
}

/** Bilinear sample of the developed footprint at absolute source position (sx, sy), clamped to the source. */
function sampleDeveloped(dev: Float32Array, fp: Rect, srcW: number, srcH: number, sx: number, sy: number): Vec3 {
  const fx = sx - 0.5;
  const fy = sy - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const px = (x: number) => Math.min(fp.w - 1, Math.max(0, Math.min(srcW - 1, Math.max(0, x)) - fp.x));
  const py = (y: number) => Math.min(fp.h - 1, Math.max(0, Math.min(srcH - 1, Math.max(0, y)) - fp.y));
  const out: Vec3 = [0, 0, 0];
  const i00 = (py(y0) * fp.w + px(x0)) * 3;
  const i10 = (py(y0) * fp.w + px(x0 + 1)) * 3;
  const i01 = (py(y0 + 1) * fp.w + px(x0)) * 3;
  const i11 = (py(y0 + 1) * fp.w + px(x0 + 1)) * 3;
  for (let c = 0; c < 3; c++) {
    const top = (dev[i00 + c] ?? 0) * (1 - tx) + (dev[i10 + c] ?? 0) * tx;
    const bottom = (dev[i01 + c] ?? 0) * (1 - tx) + (dev[i11 + c] ?? 0) * tx;
    out[c] = top * (1 - ty) + bottom * ty;
  }
  return out;
}

/**
 * Renders the output rectangle `out` of a frame (the whole output by default) and returns its RGBA8 pixels.
 * `src` must be the picture the frame was made for, not yet healed: the heal spots of P are applied to it first (an
 * export heals the full size once and renders its tiles with no spots). `overlay` shows where a mask applies.
 * `glow` is the glows of the whole picture (an export computes them once for all its tiles); without it they are made
 * from `source`, which must then be the whole picture.
 */
export function renderCpu(source: Rgba8, frame: Frame, maps: Maps, P: Params, options: { out?: Rect; clipping?: boolean; overlay?: number; glow?: GlowMaps } = {}): Uint8ClampedArray<ArrayBuffer> {
  const src = healCpu(source, spotsPx(P.heal, source.w, source.h));
  const glow = glowOn(P) ? (options.glow ?? glowOfSource(src, maps, P)) : null;
  const out = options.out ?? { x: 0, y: 0, w: frame.outW, h: frame.outH };
  const kernel = gaussianKernel(Math.max(src.w, src.h));
  const ext = grow(out, frame.outW, frame.outH);
  const fp = footprint(frame, ext, src.w, src.h, footprintMargin(kernel));
  const dev = develop(src, fp, maps, P, kernel, options.overlay ?? -1, glow);
  const fin = new Float32Array(ext.w * ext.h * 3);
  for (let y = 0; y < ext.h; y++) {
    for (let x = 0; x < ext.w; x++) {
      const ox = ext.x + x;
      const oy = ext.y + y;
      const [sx, sy] = mapPoint(frame, ox + 0.5, oy + 0.5);
      const c = finish(sampleDeveloped(dev, fp, src.w, src.h, sx, sy), ox, oy, frame.outW, frame.outH, P);
      const i = (y * ext.w + x) * 3;
      fin[i] = c[0];
      fin[i + 1] = c[1];
      fin[i + 2] = c[2];
    }
  }
  const at = (x: number, y: number, c: number) => {
    const ix = Math.min(ext.w - 1, Math.max(0, x - ext.x));
    const iy = Math.min(ext.h - 1, Math.max(0, y - ext.y));
    return fin[(iy * ext.w + ix) * 3 + c] ?? 0;
  };
  const pixels = new Uint8ClampedArray(out.w * out.h * 4);
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const ox = out.x + x;
      const oy = out.y + y;
      const c: Vec3 = [at(ox, oy, 0), at(ox, oy, 1), at(ox, oy, 2)];
      if (P.sharpen > 0) {
        for (let ch = 0; ch < 3; ch++) {
          const n = (dx: number, dy: number) => at(Math.min(frame.outW - 1, Math.max(0, ox + dx)), Math.min(frame.outH - 1, Math.max(0, oy + dy)), ch);
          const blur = (4 * n(0, 0) + 2 * (n(-1, 0) + n(1, 0) + n(0, -1) + n(0, 1)) + n(-1, -1) + n(1, -1) + n(-1, 1) + n(1, 1)) / 16;
          c[ch] = n(0, 0) + P.sharpen * (n(0, 0) - blur);
        }
      }
      const e = encode(c, ox, oy, options.clipping === true, P.space);
      const i = (y * out.w + x) * 4;
      pixels[i] = e[0];
      pixels[i + 1] = e[1];
      pixels[i + 2] = e[2];
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}
