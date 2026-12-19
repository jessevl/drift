/**
 * @file heal.ts
 * @description Heal and clone, the CPU reference: each spot replaces a disc of the original with pixels from its source, feathered at the edge. Clone copies them as they are; heal adds a smooth membrane (Shepard interpolation of the colour differences around the disc's rim, after Farbman et al.'s instant cloning) so the patch takes on the brightness and colour of its new surroundings. Spots apply in order on the 8-bit original before anything else, in sRGB-encoded values, and the source offset is a whole number of pixels, so no resampling is involved.
 *
 * Also the automatic source: the nearby disc whose surroundings look most like the spot's.
 * glslLocal.ts carries the same per-pixel code in GLSL (the HEAL pass); change both together.
 * Used by: cpuRender.ts and exportRender.ts (CPU), gpuRender.ts (spot geometry), the heal tool, session.ts (analysis).
 */
import type { Rect, Rgba8 } from './cpuRender';
import type { HealSpot } from './local';

/** Points sampled on a spot's rim for the heal membrane. */
export const RING = 24;
/** The rim lies this many pixels outside the disc, where the patch has no effect any more. */
const RING_GAP = 2;

/** A spot sized to a source of W × H pixels: what the CPU and GPU heal both read. */
export interface SpotPx {
  /** Centre (pixel-continuous), radius in pixels, feather (0.01 to 1), opacity (0 to 1). */
  tx: number;
  ty: number;
  r: number;
  feather: number;
  opacity: number;
  heal: boolean;
  /** Source minus target, whole pixels. */
  off: [number, number];
  /** Rim pixels (integer positions), the membrane's anchors. */
  ring: [number, number][];
  /** The pixels the spot may change. */
  rect: Rect;
  /** What the spot reads around its target, and around its source (rect plus rim, shifted by off), inside the picture. */
  read: Rect;
  readFrom: Rect;
}

const clampRect = (x0: number, y0: number, x1: number, y1: number, W: number, H: number): Rect => {
  const x = Math.min(W - 1, Math.max(0, x0));
  const y = Math.min(H - 1, Math.max(0, y0));
  return { x, y, w: Math.max(1, Math.min(W, x1) - x), h: Math.max(1, Math.min(H, y1) - y) };
};

export function spotsPx(spots: HealSpot[], W: number, H: number): SpotPx[] {
  const long = Math.max(W, H);
  return spots.map((s) => {
    const r = Math.max(2, s.r * long);
    const tx = s.x * W;
    const ty = s.y * H;
    const off: [number, number] = [Math.round((s.sx - s.x) * W), Math.round((s.sy - s.y) * H)];
    const rr = r + RING_GAP;
    const ring = Array.from({ length: RING }, (_, k): [number, number] => {
      const a = (k / RING) * Math.PI * 2;
      return [Math.floor(tx + rr * Math.cos(a)), Math.floor(ty + rr * Math.sin(a))];
    });
    const reach = Math.ceil(rr) + 2;
    const rx0 = Math.floor(tx) - reach;
    const ry0 = Math.floor(ty) - reach;
    const rx1 = Math.floor(tx) + reach + 1;
    const ry1 = Math.floor(ty) + reach + 1;
    return {
      tx,
      ty,
      r,
      feather: Math.max(0.01, s.feather / 100),
      opacity: s.opacity / 100,
      heal: s.mode === 'heal',
      off,
      ring,
      rect: clampRect(Math.floor(tx - r) - 1, Math.floor(ty - r) - 1, Math.ceil(tx + r) + 1, Math.ceil(ty + r) + 1, W, H),
      read: clampRect(rx0, ry0, rx1, ry1, W, H),
      readFrom: clampRect(rx0 + off[0], ry0 + off[1], rx1 + off[0], ry1 + off[1], W, H),
    };
  });
}

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A part of the picture: its pixels and where they sit in it. */
export interface Patch {
  x: number;
  y: number;
  img: Rgba8;
}

/**
 * One spot: the new RGBA pixels of its rectangle, read from `tgt` (the picture around the target) and `from` (around
 * the source), patches of a W × H picture. The reference of the GPU heal pass.
 */
export function healRect(s: SpotPx, tgt: Patch, from: Patch, W: number, H: number): Uint8ClampedArray<ArrayBuffer> {
  const read = (p: Patch, x: number, y: number, c: number) => {
    const px = Math.min(W - 1, Math.max(0, x)) - p.x;
    const py = Math.min(H - 1, Math.max(0, y)) - p.y;
    return (p.img.data[(py * p.img.w + px) * 4 + c] ?? 0) / 255;
  };
  const diff: number[][] = s.ring.map(([bx, by]) => {
    const d = [0, 0, 0];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        for (let c = 0; c < 3; c++) d[c] = (d[c] ?? 0) + (read(tgt, bx + dx, by + dy, c) - read(from, bx + dx + s.off[0], by + dy + s.off[1], c)) / 9;
    return d;
  });
  const { rect } = s;
  const out = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const o = ((y - rect.y) * rect.w + (x - rect.x)) * 4;
      out[o + 3] = 255;
      const d = Math.hypot(x + 0.5 - s.tx, y + 0.5 - s.ty) / s.r;
      if (d >= 1) {
        for (let c = 0; c < 3; c++) out[o + c] = Math.round(read(tgt, x, y, c) * 255);
        continue;
      }
      const alpha = s.opacity * (1 - sstep(1 - s.feather, 1, d));
      const m = [0, 0, 0];
      if (s.heal) {
        let sum = 0;
        for (let k = 0; k < s.ring.length; k++) {
          const [bx = 0, by = 0] = s.ring[k] ?? [];
          const w = 1 / ((x - bx) * (x - bx) + (y - by) * (y - by) + 1);
          sum += w;
          for (let c = 0; c < 3; c++) m[c] = (m[c] ?? 0) + w * (diff[k]?.[c] ?? 0);
        }
        for (let c = 0; c < 3; c++) m[c] = (m[c] ?? 0) / sum;
      }
      for (let c = 0; c < 3; c++) {
        const t = read(tgt, x, y, c);
        const v = read(from, x + s.off[0], y + s.off[1], c) + (m[c] ?? 0);
        out[o + c] = Math.floor(Math.min(1, Math.max(0, t + (v - t) * alpha)) * 255 + 0.5);
      }
    }
  }
  return out;
}

/** A healed copy of `src` (src itself when there are no spots): the spots one after the other on the whole picture. */
export function healCpu(src: Rgba8, spots: SpotPx[]): Rgba8 {
  if (spots.length === 0) return src;
  const img: Rgba8 = { w: src.w, h: src.h, data: new Uint8ClampedArray(src.data) };
  const whole: Patch = { x: 0, y: 0, img };
  for (const s of spots) {
    const px = healRect(s, whole, whole, img.w, img.h);
    for (let y = 0; y < s.rect.h; y++) img.data.set(px.subarray(y * s.rect.w * 4, (y + 1) * s.rect.w * 4), ((s.rect.y + y) * img.w + s.rect.x) * 4);
  }
  return img;
}

/**
 * The automatic source of a spot at (tx, ty) with radius r (pixels of `img`): among discs at a few distances and
 * sixteen directions that fit on the picture, the one whose rim looks most like the spot's rim and whose inside is
 * close to the spot's surroundings (so a blemish is not copied over a blemish). Answers pixel coordinates.
 */
export function findHealSource(img: Rgba8, tx: number, ty: number, r: number): [number, number] {
  const { w: W, h: H, data } = img;
  const lum = (x: number, y: number) => {
    const i = (Math.min(H - 1, Math.max(0, Math.round(y))) * W + Math.min(W - 1, Math.max(0, Math.round(x)))) * 4;
    return [(data[i] ?? 0) / 255, (data[i + 1] ?? 0) / 255, (data[i + 2] ?? 0) / 255];
  };
  const rim = (cx: number, cy: number) => {
    const out: number[][] = [];
    for (const k of [1.15, 1.5]) for (let i = 0; i < 20; i++) out.push(lum(cx + r * k * Math.cos((i / 20) * Math.PI * 2), cy + r * k * Math.sin((i / 20) * Math.PI * 2)));
    return out;
  };
  const target = rim(tx, ty);
  const mean = [0, 1, 2].map((c) => target.reduce((s, p) => s + (p[c] ?? 0), 0) / target.length);
  let best: [number, number] = [Math.min(W - r - 3, tx + 3 * r), ty];
  let bestScore = Infinity;
  const margin = r * 1.6 + 3;
  for (const dist of [2.4, 3.2, 4.5, 6]) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const cx = tx + Math.cos(a) * dist * r;
      const cy = ty + Math.sin(a) * dist * r;
      if (cx < margin || cy < margin || cx > W - margin || cy > H - margin) continue;
      const cand = rim(cx, cy);
      let score = 0;
      for (let i = 0; i < cand.length; i++) for (let c = 0; c < 3; c++) score += ((cand[i]?.[c] ?? 0) - (target[i]?.[c] ?? 0)) ** 2;
      score /= cand.length;
      for (let i = 0; i < 12; i++) {
        const p = lum(cx + 0.5 * r * Math.cos((i / 12) * Math.PI * 2), cy + 0.5 * r * Math.sin((i / 12) * Math.PI * 2));
        for (let c = 0; c < 3; c++) score += (((p[c] ?? 0) - (mean[c] ?? 0)) ** 2 * 0.5) / 12;
      }
      score *= 1 + dist * 0.02;
      if (score < bestScore) {
        bestScore = score;
        best = [cx, cy];
      }
    }
  }
  return best;
}
