/**
 * @file brush.ts
 * @description Rasterises the masks' brush strokes for one render: each brush component gets a coverage channel over the footprint being developed, at the source's own resolution, so a stroke stored as a few hundred points draws as sharply on a 24 MP export tile as on the screen proxy. A stroke covers the pixels near its path with a soft edge (the feather), then adds its flow to the coverage (or takes it away, for an eraser), so strokes build up like paint.
 *
 * The coverage is computed once on the CPU and both renderers read the same bytes (two RGBA8 planes, eight layers),
 * which keeps the GPU and the reference identical.
 * Used by: cpuRender.ts and gpuRender.ts (the local pass).
 */
import type { Rect } from './cpuRender';
import { brushLayers, type BrushStroke, type Mask } from './local';

/** Two RGBA planes of the footprint: layer k is plane k >> 2, channel k & 3. */
export interface BrushPlanes {
  planes: [Uint8Array, Uint8Array];
  w: number;
  h: number;
}

const sstep = (a: number, b: number, x: number) => {
  if (b <= a) return x < b ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** One stroke's reach (0 to 1) over the footprint, into `reach` (reset by the caller), and the box it touched. */
function strokeReach(stroke: BrushStroke, fp: Rect, W: number, H: number, reach: Float32Array): Rect | null {
  const long = Math.max(W, H);
  const r = Math.max(0.5, stroke.size * long);
  const inner = 1 - stroke.feather / 100;
  const pts = stroke.points.map(([x, y]) => [x * W, y * H] as [number, number]);
  const first = pts[0];
  if (!first) return null;
  if (pts.length === 1) pts.push(first);
  let box: Rect | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i] ?? first;
    const [bx, by] = pts[i + 1] ?? first;
    const x0 = Math.max(fp.x, Math.floor(Math.min(ax, bx) - r));
    const y0 = Math.max(fp.y, Math.floor(Math.min(ay, by) - r));
    const x1 = Math.min(fp.x + fp.w, Math.ceil(Math.max(ax, bx) + r) + 1);
    const y1 = Math.min(fp.y + fp.h, Math.ceil(Math.max(ay, by) + r) + 1);
    if (x0 >= x1 || y0 >= y1) continue;
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const px = x + 0.5;
        const py = y + 0.5;
        const t = len > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
        const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) / r;
        if (d >= 1) continue;
        const v = 1 - sstep(inner, 1, d);
        const i = (y - fp.y) * fp.w + (x - fp.x);
        if (v > (reach[i] ?? 0)) reach[i] = v;
      }
    }
    box = box ? { x: Math.min(box.x, x0), y: Math.min(box.y, y0), w: Math.max(box.x + box.w, x1) - Math.min(box.x, x0), h: Math.max(box.y + box.h, y1) - Math.min(box.y, y0) } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  return box;
}

/** The brush layers of `masks` over footprint `fp` of a W × H source, or null when no mask has a brush. */
export function rasterizeBrushes(masks: Mask[], fp: Rect, W: number, H: number): BrushPlanes | null {
  const layers = brushLayers(masks);
  if (layers.size === 0) return null;
  const n = fp.w * fp.h;
  const planes: [Uint8Array, Uint8Array] = [new Uint8Array(n * 4), new Uint8Array(n * 4)];
  const cover = new Float32Array(n);
  const reach = new Float32Array(n);
  for (const [component, layer] of layers) {
    if (component.kind !== 'brush') continue;
    cover.fill(0);
    for (const stroke of component.strokes) {
      const box = strokeReach(stroke, fp, W, H, reach);
      if (!box) continue;
      const flow = stroke.flow / 100;
      for (let y = box.y - fp.y; y < box.y - fp.y + box.h; y++) {
        for (let x = box.x - fp.x; x < box.x - fp.x + box.w; x++) {
          const i = y * fp.w + x;
          const s = (reach[i] ?? 0) * flow;
          const c = cover[i] ?? 0;
          cover[i] = stroke.erase ? c * (1 - s) : c + (1 - c) * s;
          reach[i] = 0;
        }
      }
    }
    const plane = layer < 4 ? planes[0] : planes[1];
    const ch = layer & 3;
    for (let i = 0; i < n; i++) plane[i * 4 + ch] = Math.round((cover[i] ?? 0) * 255);
  }
  return { planes, w: fp.w, h: fp.h };
}
