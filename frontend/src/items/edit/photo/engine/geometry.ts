/**
 * @file geometry.ts
 * @description Crop, straighten, flip and quarter turns: the size of the output and the affine map from an output pixel back to the source pixel it shows; the largest crop that stays inside a straightened picture; aspect ratios; and the crop rectangle's moves and corner drags.
 *
 * Order: the source is turned in quarter turns, flipped, straightened about the centre, then cropped. The crop is in
 * fractions of the turned picture, so a crop survives a change of resolution (proxy, export).
 * Used by: cpuRender.ts, gpuRender.ts, the crop tool.
 */
import type { Recipe } from './recipe';

export type Geometry = Recipe['geometry'];
export type CropRect = Geometry['crop'];

/** Source x and y as an affine function of output x and y (pixel-continuous coordinates, centres at i + 0.5). */
export interface Frame {
  outW: number;
  outH: number;
  /** src.x = m[0]·x + m[1]·y + m[2]; src.y = m[3]·x + m[4]·y + m[5]. */
  m: [number, number, number, number, number, number];
}

/** The size of the picture after its quarter turns. */
export function turnedSize(g: Pick<Geometry, 'rotate'>, w: number, h: number): [number, number] {
  return g.rotate % 180 === 0 ? [w, h] : [h, w];
}

/** A point of the turned, flipped and straightened frame back to the source. */
function toSource(g: Geometry, srcW: number, srcH: number, X: number, Y: number): [number, number] {
  const [rw, rh] = turnedSize(g, srcW, srcH);
  const a = (-g.angle * Math.PI) / 180;
  const cx = rw / 2;
  const cy = rh / 2;
  let x = cx + (X - cx) * Math.cos(a) - (Y - cy) * Math.sin(a);
  let y = cy + (X - cx) * Math.sin(a) + (Y - cy) * Math.cos(a);
  if (g.flipH) x = rw - x;
  if (g.flipV) y = rh - y;
  switch (g.rotate) {
    case 90:
      return [y, srcH - x];
    case 180:
      return [srcW - x, srcH - y];
    case 270:
      return [srcW - y, x];
    default:
      return [x, y];
  }
}

/** The output frame of a source of srcW × srcH, scaled (the proxy renders at a fraction of the source). */
export function frameOf(g: Geometry, srcW: number, srcH: number, scale = 1): Frame {
  const [rw, rh] = turnedSize(g, srcW, srcH);
  const cw = g.crop.w * rw;
  const ch = g.crop.h * rh;
  const outW = Math.max(1, Math.round(cw * scale));
  const outH = Math.max(1, Math.round(ch * scale));
  const point = (x: number, y: number) => toSource(g, srcW, srcH, g.crop.x * rw + (x * cw) / outW, g.crop.y * rh + (y * ch) / outH);
  const o = point(0, 0);
  const ex = point(1, 0);
  const ey = point(0, 1);
  return { outW, outH, m: [ex[0] - o[0], ey[0] - o[0], o[0], ex[1] - o[1], ey[1] - o[1], o[1]] };
}

export function mapPoint(f: Frame, x: number, y: number): [number, number] {
  return [f.m[0] * x + f.m[1] * y + f.m[2], f.m[3] * x + f.m[4] * y + f.m[5]];
}

/** The output position that shows source position (sx, sy): mapPoint backwards (the frame's map is always invertible). */
export function unmapPoint(f: Frame, sx: number, sy: number): [number, number] {
  const [a, b, c, d, e, g] = f.m;
  const det = a * e - b * d;
  const x = sx - c;
  const y = sy - g;
  return [(e * x - b * y) / det, (a * y - d * x) / det];
}

/** Source pixels per output pixel (the frame's scale; straightening and turns do not change it). */
export function frameScale(f: Frame): number {
  return Math.hypot(f.m[0], f.m[3]);
}

/** Whether the crop's corners all lie on the straightened picture (no empty corners). */
export function cropFits(g: Geometry, rw: number, rh: number): boolean {
  const a = (-g.angle * Math.PI) / 180;
  const corners = [
    [g.crop.x, g.crop.y],
    [g.crop.x + g.crop.w, g.crop.y],
    [g.crop.x, g.crop.y + g.crop.h],
    [g.crop.x + g.crop.w, g.crop.y + g.crop.h],
  ];
  return corners.every(([fx = 0, fy = 0]) => {
    const X = fx * rw - rw / 2;
    const Y = fy * rh - rh / 2;
    const x = X * Math.cos(a) - Y * Math.sin(a);
    const y = X * Math.sin(a) + Y * Math.cos(a);
    return Math.abs(x) <= rw / 2 + 1e-6 && Math.abs(y) <= rh / 2 + 1e-6;
  });
}

/** Shrinks the crop about its centre (keeping its shape) until it fits the straightened picture. */
export function fitCrop(g: Geometry, rw: number, rh: number): CropRect {
  const c = g.crop;
  if (cropFits(g, rw, rh)) return c;
  const cx = c.x + c.w / 2;
  const cy = c.y + c.h / 2;
  const at = (s: number): CropRect => ({ x: cx - (c.w * s) / 2, y: cy - (c.h * s) / 2, w: c.w * s, h: c.h * s });
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (cropFits({ ...g, crop: at(mid) }, rw, rh)) lo = mid;
    else hi = mid;
  }
  return at(lo);
}

/** The largest centred crop of the given pixel aspect (null keeps the picture's) inside the straightened picture. */
export function largestCrop(angle: number, rw: number, rh: number, aspect: number | null): CropRect {
  const ratio = aspect ?? rw / rh;
  // Start from the largest rectangle of that ratio in the frame, then shrink it to fit the rotation.
  const w = ratio >= rw / rh ? 1 : (ratio * rh) / rw;
  const h = ratio >= rw / rh ? rw / ratio / rh : 1;
  const start: CropRect = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  return fitCrop({ crop: start, angle, flipH: false, flipV: false, rotate: 0, ratio: 'free' }, rw, rh);
}

/** The crop ratios on offer; "original" is the picture's own. */
export const RATIOS: { id: string; label: string; value: number | null }[] = [
  { id: 'free', label: 'Free', value: null },
  { id: 'original', label: 'Original', value: null },
  { id: '1:1', label: 'Square', value: 1 },
  { id: '4:5', label: '4:5', value: 4 / 5 },
  { id: '5:4', label: '5:4', value: 5 / 4 },
  { id: '3:2', label: '3:2', value: 3 / 2 },
  { id: '2:3', label: '2:3', value: 2 / 3 },
  { id: '16:9', label: '16:9', value: 16 / 9 },
  { id: '9:16', label: '9:16', value: 9 / 16 },
];

/** The pixel aspect a ratio id asks for, or null for a free crop. */
export function aspectOf(id: string, rw: number, rh: number): number | null {
  if (id === 'original') return rw / rh;
  return RATIOS.find((r) => r.id === id)?.value ?? null;
}

/** The smallest side a crop may have, as a fraction. */
export const MIN_SIDE = 0.05;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Moves the crop by a delta without leaving the picture. */
export function moveCrop(c: CropRect, dx: number, dy: number): CropRect {
  return { ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) };
}

/** Drags one corner by a delta (fractions); the opposite corner stays. With an aspect (pixels), the height follows the width. */
export function resizeCrop(c: CropRect, corner: 'nw' | 'ne' | 'sw' | 'se', dx: number, dy: number, aspect: number | null, rw: number, rh: number): CropRect {
  let left = c.x;
  let top = c.y;
  let right = c.x + c.w;
  let bottom = c.y + c.h;
  if (corner.includes('w')) left = clamp(left + dx, 0, right - MIN_SIDE);
  else right = clamp(right + dx, left + MIN_SIDE, 1);
  if (corner.includes('n')) top = clamp(top + dy, 0, bottom - MIN_SIDE);
  else bottom = clamp(bottom + dy, top + MIN_SIDE, 1);
  if (aspect !== null) {
    const w = right - left;
    let h = (w * rw) / aspect / rh;
    const room = corner.includes('n') ? bottom : 1 - top;
    if (h > room) {
      h = room;
      const fw = (h * rh * aspect) / rw;
      if (corner.includes('w')) left = right - fw;
      else right = left + fw;
    }
    if (corner.includes('n')) top = bottom - h;
    else bottom = top + h;
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The crop reshaped to an aspect around its centre, as large as the picture allows. */
export function applyAspect(c: CropRect, aspect: number | null, rw: number, rh: number): CropRect {
  if (aspect === null) return c;
  let w = c.w;
  let h = (w * rw) / aspect / rh;
  if (h > 1) {
    h = 1;
    w = (h * rh * aspect) / rw;
  }
  const cx = c.x + c.w / 2;
  const cy = c.y + c.h / 2;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}
