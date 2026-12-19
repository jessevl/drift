/**
 * @file local.ts
 * @description The recipe's local edits: heal and clone spots, and masks (linear and radial gradients, brush strokes, luminance and colour ranges, combined by add, subtract and intersect) with the adjustments each mask carries. Their types, defaults, a defensive reader for each, and the brush stroke's simplification, so a recipe stays small and independent of resolution.
 *
 * Positions are fractions of the base original as it is decoded (upright, before any turn, flip, straighten or crop),
 * so a mask or a spot stays on the same part of the photo whatever the framing; sizes are fractions of its long edge.
 * Used by: recipe.ts (reading), params.ts and the local passes, the mask and heal tools.
 */

export type MaskOp = 'add' | 'subtract' | 'intersect';
export const MASK_OPS: MaskOp[] = ['add', 'subtract', 'intersect'];

export interface BrushStroke {
  erase: boolean;
  /** Radius, as a fraction of the long edge. */
  size: number;
  /** 0 (hard edge) to 100. */
  feather: number;
  /** 0 to 100: how much one stroke adds (or takes away). */
  flow: number;
  points: [number, number][];
}

interface ComponentBase {
  op: MaskOp;
  invert: boolean;
}

export type MaskComponent =
  | (ComponentBase & { kind: 'linear'; x1: number; y1: number; x2: number; y2: number })
  | (ComponentBase & { kind: 'radial'; cx: number; cy: number; rx: number; ry: number; angle: number; feather: number })
  | (ComponentBase & { kind: 'brush'; strokes: BrushStroke[] })
  | (ComponentBase & { kind: 'luminance'; lo: number; hi: number; smooth: number })
  | (ComponentBase & { kind: 'color'; l: number; a: number; b: number; range: number });

export type MaskKind = MaskComponent['kind'];

/** What a mask changes where it applies; the same scales as the global sliders (exposure in stops). */
export interface MaskAdjust {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  temp: number;
  tint: number;
  saturation: number;
  clarity: number;
}

export interface Mask {
  id: string;
  name: string;
  invert: boolean;
  /** 0 to 100. */
  amount: number;
  components: MaskComponent[];
  adjust: MaskAdjust;
}

export interface HealSpot {
  mode: 'heal' | 'clone';
  /** Where the spot is (target) and where it takes its pixels from (source). */
  x: number;
  y: number;
  sx: number;
  sy: number;
  /** Radius, as a fraction of the long edge. */
  r: number;
  /** 0 to 100. */
  feather: number;
  /** 0 to 100. */
  opacity: number;
}

/** Limits that keep a recipe under the server's size bound and the passes' tables small. */
export const MAX_MASKS = 16;
export const MAX_COMPONENTS = 8;
/** The brush layers the GPU pass reads (two RGBA textures): one channel per brush component. */
export const MAX_BRUSH_LAYERS = 8;
export const MAX_SPOTS = 200;
export const MAX_STROKES = 400;
export const MAX_POINTS = 4000;

export const zeroAdjust = (): MaskAdjust => ({ exposure: 0, contrast: 0, highlights: 0, shadows: 0, temp: 0, tint: 0, saturation: 0, clarity: 0 });

/** A component of a kind with its starting shape: gradients across the middle, a range of the midtones. */
export function newComponent<K extends MaskKind>(kind: K, op: MaskOp = 'add'): Extract<MaskComponent, { kind: K }> {
  return makeComponent(kind, op) as Extract<MaskComponent, { kind: K }>;
}

function makeComponent(kind: MaskKind, op: MaskOp): MaskComponent {
  const base = { op, invert: false };
  switch (kind) {
    case 'linear':
      return { ...base, kind, x1: 0.5, y1: 0.3, x2: 0.5, y2: 0.6 };
    case 'radial':
      return { ...base, kind, cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.15, angle: 0, feather: 50 };
    case 'brush':
      return { ...base, kind, strokes: [] };
    case 'luminance':
      return { ...base, kind, lo: 25, hi: 75, smooth: 20 };
    case 'color':
      return { ...base, kind, l: 0.6, a: 0.05, b: 0.05, range: 30 };
  }
}

export function newMask(kind: MaskKind, existing: Mask[]): Mask {
  let n = existing.length + 1;
  while (existing.some((m) => m.name === `Mask ${n}`)) n++;
  return { id: Math.random().toString(36).slice(2, 10), name: `Mask ${n}`, invert: false, amount: 100, components: [newComponent(kind)], adjust: zeroAdjust() };
}

// --- Reading ---------------------------------------------------------------------------------------------------------

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown, lo: number, hi: number, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** Positions may sit a little outside the picture (a gradient's far end, a spot's source dragged to the edge). */
const pos = (v: unknown, fallback = 0.5) => num(v, -1, 2, fallback);

function readStroke(v: unknown): BrushStroke | null {
  const o = obj(v);
  const points = list(o.points)
    .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number' && typeof p[1] === 'number' && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .slice(0, MAX_POINTS)
    .map(([x, y]) => [pos(x), pos(y)] as [number, number]);
  if (points.length === 0) return null;
  return { erase: o.erase === true, size: num(o.size, 0.001, 0.5, 0.03), feather: num(o.feather, 0, 100, 50), flow: num(o.flow, 1, 100, 100), points };
}

function readComponent(v: unknown): MaskComponent | null {
  const o = obj(v);
  const op = MASK_OPS.includes(o.op as MaskOp) ? (o.op as MaskOp) : 'add';
  const base = { op, invert: o.invert === true };
  switch (o.kind) {
    case 'linear':
      return { ...base, kind: 'linear', x1: pos(o.x1), y1: pos(o.y1, 0.3), x2: pos(o.x2), y2: pos(o.y2, 0.6) };
    case 'radial':
      return { ...base, kind: 'radial', cx: pos(o.cx), cy: pos(o.cy), rx: num(o.rx, 0.002, 2, 0.2), ry: num(o.ry, 0.002, 2, 0.15), angle: num(o.angle, -180, 180), feather: num(o.feather, 0, 100, 50) };
    case 'brush':
      return { ...base, kind: 'brush', strokes: list(o.strokes).slice(0, MAX_STROKES).map(readStroke).filter((s): s is BrushStroke => s !== null) };
    case 'luminance': {
      const lo = num(o.lo, 0, 100, 25);
      return { ...base, kind: 'luminance', lo, hi: num(o.hi, lo, 100, 75), smooth: num(o.smooth, 0, 100, 20) };
    }
    case 'color':
      return { ...base, kind: 'color', l: num(o.l, 0, 1, 0.6), a: num(o.a, -0.5, 0.5), b: num(o.b, -0.5, 0.5), range: num(o.range, 0, 100, 30) };
    default:
      return null;
  }
}

/** Masks from anything: unknown kinds dropped, numbers clamped, at most MAX_BRUSH_LAYERS brush components in all. */
export function readMasks(v: unknown): Mask[] {
  let brushes = 0;
  return list(v)
    .slice(0, MAX_MASKS)
    .map((m, i): Mask => {
      const o = obj(m);
      const a = obj(o.adjust);
      const components = list(o.components)
        .slice(0, MAX_COMPONENTS)
        .map(readComponent)
        .filter((c): c is MaskComponent => c !== null && (c.kind !== 'brush' || ++brushes <= MAX_BRUSH_LAYERS));
      return {
        id: typeof o.id === 'string' && o.id.length > 0 && o.id.length <= 32 ? o.id : `m${i}`,
        name: typeof o.name === 'string' && o.name.trim().length > 0 ? o.name.slice(0, 40) : `Mask ${i + 1}`,
        invert: o.invert === true,
        amount: num(o.amount, 0, 100, 100),
        components,
        adjust: {
          exposure: num(a.exposure, -4, 4),
          contrast: num(a.contrast, -100, 100),
          highlights: num(a.highlights, -100, 100),
          shadows: num(a.shadows, -100, 100),
          temp: num(a.temp, -100, 100),
          tint: num(a.tint, -100, 100),
          saturation: num(a.saturation, -100, 100),
          clarity: num(a.clarity, -100, 100),
        },
      };
    })
    .filter((m) => m.components.length > 0);
}

export function readHeal(v: unknown): HealSpot[] {
  return list(v)
    .slice(0, MAX_SPOTS)
    .map((s): HealSpot => {
      const o = obj(s);
      return {
        mode: o.mode === 'clone' ? 'clone' : 'heal',
        x: num(o.x, 0, 1, 0.5),
        y: num(o.y, 0, 1, 0.5),
        sx: num(o.sx, 0, 1, 0.5),
        sy: num(o.sy, 0, 1, 0.5),
        r: num(o.r, 0.001, 0.25, 0.02),
        feather: num(o.feather, 0, 100, 50),
        opacity: num(o.opacity, 0, 100, 100),
      };
    });
}

/** Number of brush components before mask `m`'s component `c`: its layer (texture channel). */
export function brushLayers(masks: Mask[]): Map<MaskComponent, number> {
  const out = new Map<MaskComponent, number>();
  for (const m of masks) for (const c of m.components) if (c.kind === 'brush' && out.size < MAX_BRUSH_LAYERS) out.set(c, out.size);
  return out;
}

// --- Strokes ---------------------------------------------------------------------------------------------------------

function segmentDistance(p: [number, number], a: [number, number], b: [number, number], aspect: number): number {
  const ax = a[0] * aspect;
  const bx = b[0] * aspect;
  const px = p[0] * aspect;
  const dx = bx - ax;
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), p[1] - (a[1] + t * dy));
}

/**
 * A stroke's points with the ones that add nothing dropped (Ramer–Douglas–Peucker within `tolerance`, a fraction of
 * the long edge) and rounded to 1/10 000, so a long stroke is a few hundred bytes in the recipe. `aspect` is the
 * picture's width over height; points are fractions of each side.
 */
export function simplifyStroke(points: [number, number][], tolerance: number, aspect: number): [number, number][] {
  const round = (p: [number, number]): [number, number] => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4];
  if (points.length <= 2) return points.map(round);
  // Distances are measured in units of the picture's height; the tolerance is of the long edge.
  const tol = tolerance * Math.max(1, aspect);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop() ?? [0, 0];
    const a = points[i0];
    const b = points[i1];
    if (!a || !b) continue;
    let worst = -1;
    let at = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const p = points[i];
      if (!p) continue;
      const d = segmentDistance(p, a, b, aspect);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tol && at > 0) {
      keep[at] = 1;
      stack.push([i0, at], [at, i1]);
    }
  }
  return points.filter((_, i) => keep[i] === 1).map(round);
}
