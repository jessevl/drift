/**
 * @file empties.ts
 * @description The empty states' pictures: one small clay object per section, waiting for its first thing, grey with one coral detail. A box with its flaps open for a folder, an open notebook with a ribbon for Pages, a clipboard and a steaming mug for Tasks, an easel for Whiteboards, a card-file drawer for Bases, a camera and a print for Photos, an open album with empty corners for Albums, a bin for the Trash; for the drive's lists a star on its block (Starred), a mailbox with its flag down (Shared), an hourglass (Recent) and a desk bell (Activity). Also the film reel a video shows while it has no thumbnail, and the moments the objects come back: the open box under a drop and a section's object breathing while it opens.
 *
 * Used by: Pictures (Frameer's EmptyState, through EmptyPictures).
 */
import { Clay, material, type ClayPalette } from '@frameer/clay/clay';
import { steam } from '@frameer/clay/draw';
import type { EmptyScene, SectionScene } from './emptyScenes';
import { drawObject } from './objects';

// A circle standing in the plane y = y0, facing the viewer's left (the camera's lens).
function circleY(K: Clay, x0: number, y0: number, z0: number, r: number, fill: string) {
  const pts: [number, number, number][] = [];
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 16) pts.push([x0 + Math.cos(a) * r, y0, z0 + Math.sin(a) * r]);
  K.poly(pts, fill);
}

const SCENES: Record<Exclude<EmptyScene, 'lantern'>, (K: Clay, t: number) => void> = {
  drive(K) {
    const { g: G, coral } = K.pal;
    const m = (c: string) => material(c, K.pal);
    K.shadow(0.1, 0.1, 0, 1.7);
    K.poly([[-0.9, -0.7, 1.1], [0.9, -0.7, 1.1], [0.9, -1.15, 1.55], [-0.9, -1.15, 1.55]], m(G[3]).t, G[4]);
    K.poly([[-0.9, -0.7, 1.1], [-0.9, 0.7, 1.1], [-1.35, 0.7, 1.55], [-1.35, -0.7, 1.55]], m(G[3]).l, G[4]);
    K.box(-0.9, -0.7, 0, 1.8, 1.4, 1.1, G[3], { flat: true });
    K.poly([[-0.9, -0.7, 1.1], [0.9, -0.7, 1.1], [0.9, 0.7, 1.1], [-0.9, 0.7, 1.1]], G[5]);
    K.poly([[-0.9, 0.7, 1.1], [0.9, 0.7, 1.1], [0.9, 1.15, 1.5], [-0.9, 1.15, 1.5]], m(G[2]).t, G[4]);
    K.poly([[0.9, -0.7, 1.1], [0.9, 0.7, 1.1], [1.35, 0.7, 1.5], [1.35, -0.7, 1.5]], m(G[3]).r, G[4]);
    K.line([-0.05, 0.7, 1.08], [-0.05, 0.7, 0.55], coral, 4);
  },
  pages(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0.1, 0, 1.8);
    K.box(-1.18, -0.78, 0, 2.36, 1.56, 0.07, G[6], { flat: true });
    K.box(-1.1, -0.7, 0.07, 1.06, 1.4, 0.12, G[1]);
    K.box(0.04, -0.7, 0.07, 1.06, 1.4, 0.12, G[0]);
    for (let i = 0; i < 4; i++) {
      K.line([-0.95, -0.45 + i * 0.25, 0.2], [-0.2, -0.45 + i * 0.25, 0.2], G[3], 1);
      K.line([0.2, -0.45 + i * 0.25, 0.2], [0.85 - (i === 3 ? 0.35 : 0), -0.45 + i * 0.25, 0.2], G[3], 1);
    }
    K.line([-0.02, -0.4, 0.2], [-0.02, 0.72, 0.2], coral, 3).line([-0.02, 0.72, 0.2], [0.02, 0.8, -0.15], coral, 3);
    K.line([0.55, 1.15, 0.05], [1.45, 0.45, 0.05], G[7], 4).line([0.55, 1.15, 0.05], [0.45, 1.23, 0.05], G[5], 2);
  },
  tasks(K, t) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.9);
    K.box(-1.0, -0.8, 0, 1.4, 1.8, 0.08, G[5]);
    K.box(-0.92, -0.65, 0.08, 1.24, 1.5, 0.02, G[0], { flat: true });
    K.box(-0.55, -0.88, 0.1, 0.5, 0.26, 0.12, G[6]);
    for (let i = 0; i < 3; i++) {
      const y = -0.35 + i * 0.4;
      K.box(-0.75, y, 0.1, 0.2, 0.2, 0.01, G[3], { flat: true });
      K.line([-0.2, y + 0.1, 0.11], [0.15, y + 0.1, 0.11], G[3], 1.5);
      const c = K.c;
      c.beginPath();
      c.moveTo(...K.p(-0.72, y + 0.12, 0.12));
      c.lineTo(...K.p(-0.65, y + 0.18, 0.12));
      c.lineTo(...K.p(-0.5, y - 0.02, 0.12));
      c.strokeStyle = coral;
      c.lineWidth = 2;
      c.lineCap = 'round';
      c.stroke();
    }
    K.shadow(1.1, 0.6, 0, 0.45, 0.2);
    K.cyl(1.1, 0.6, 0, 0.28, 0.55, G[2], { topFill: G[6] });
    if (t) steam(K, 1.1, 0.6, 0.6, t);
  },
  whiteboards(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0.1, 0, 1.6);
    K.line([0, -0.6, 0], [0, -0.02, 1.95], G[6], 3);
    K.box(-0.95, 0, 0.8, 1.9, 0.08, 1.25, G[1]);
    K.line([-0.75, 0.4, 0], [-0.55, 0.12, 0.8], G[6], 3).line([0.75, 0.4, 0], [0.55, 0.12, 0.8], G[6], 3);
    K.box(-0.95, 0.08, 0.72, 1.9, 0.22, 0.08, G[5]);
    K.line([0.15, 0.2, 0.84], [0.55, 0.2, 0.84], coral, 4);
  },
  bases(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0.3, 0, 1.6);
    K.box(-0.6, -0.6, 0, 1.2, 1.2, 1.65, G[4]);
    for (const z of [0.55, 1.1]) K.line([-0.6, 0.6, z], [0.6, 0.6, z], G[6], 1);
    for (const z of [0.27, 0.82]) K.line([-0.12, 0.6, z], [0.12, 0.6, z], G[6], 2.5);
    K.box(-0.5, 0.6, 1.14, 1.0, 0.62, 0.42, G[3]);
    for (let i = 0; i < 5; i++) K.box(-0.4, 0.68 + i * 0.1, 1.2, 0.8, 0.03, 0.42 + (i === 2 ? 0.1 : 0), i === 2 ? G[0] : G[1], { flat: true });
    K.poly([[-0.3, 0.9, 1.72], [-0.05, 0.9, 1.72], [-0.05, 0.9, 1.84], [-0.3, 0.9, 1.84]], coral);
    K.line([-0.12, 1.22, 1.35], [0.12, 1.22, 1.35], G[6], 2.5);
  },
  photos(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0.2, 0, 1.7);
    K.box(-0.75, -0.5, 0, 1.5, 1.0, 1.0, G[2]);
    K.box(-0.75, -0.5, 1.0, 0.6, 0.45, 0.14, G[4]);
    circleY(K, 0.1, 0.5, 0.5, 0.36, G[6]);
    circleY(K, 0.1, 0.5, 0.5, 0.22, G[8]);
    circleY(K, 0.02, 0.5, 0.58, 0.06, G[3]);
    K.cyl(0.45, -0.2, 1.0, 0.1, 0.06, coral);
    K.shadow(0.55, 1.2, 0, 0.6, 0.12);
    K.box(0.15, 0.85, 0, 0.85, 0.7, 0.02, G[0], { flat: true });
    K.box(0.25, 0.92, 0.02, 0.65, 0.48, 0.005, G[3], { flat: true });
  },
  album(K) {
    const { g: G, coral } = K.pal;
    const c = K.c;
    K.shadow(0, 0, 0, 1.5, 0.14);
    K.box(-1.05, -0.7, 0, 2.1, 1.4, 0.08, G[5], { flat: true });
    K.box(-1.0, -0.65, 0.08, 0.97, 1.3, 0.06, G[1]);
    K.box(0.03, -0.65, 0.08, 0.97, 1.3, 0.06, G[0]);
    // Four empty places, dashed, each held by two corners; one corner is coral.
    for (const [x, y] of [[-0.75, -0.45], [0.25, -0.45], [-0.75, 0.05], [0.25, 0.05]] as const) {
      K.path([[x, y, 0.15], [x + 0.5, y, 0.15], [x + 0.5, y + 0.38, 0.15], [x, y + 0.38, 0.15]]);
      c.setLineDash([2, 2]);
      c.strokeStyle = G[4];
      c.lineWidth = 1;
      c.stroke();
      c.setLineDash([]);
      K.poly([[x, y, 0.15], [x + 0.1, y, 0.15], [x, y + 0.1, 0.15]], x === 0.25 && y === -0.45 ? coral : G[5]);
      K.poly([[x + 0.5, y + 0.38, 0.15], [x + 0.4, y + 0.38, 0.15], [x + 0.5, y + 0.28, 0.15]], G[5]);
    }
  },
  trash(K) {
    const { g: G } = K.pal;
    const m = material(G[3], K.pal);
    K.shadow(0, 0, 0, 1.2);
    K.cyl(0, 0, 0, 0.62, 1.15, G[3], { topFill: G[6] });
    K.ring(0, 0, 1.15, 0.62, m.t, 2);
    for (let i = -2; i <= 2; i++) {
      const [x, y] = K.p(i * 0.19, 0.62, 0.15);
      const [, y2] = K.p(i * 0.19, 0.62, 1.0);
      K.c.beginPath();
      K.c.moveTo(x, y);
      K.c.lineTo(x, y2);
      K.c.strokeStyle = m.r;
      K.c.lineWidth = 1;
      K.c.stroke();
    }
    K.shadow(1.05, 0.75, 0, 0.32, 0.2);
    K.sphere(1.05, 0.75, 0.2, 0.22, G[1]);
    K.line([0.95, 0.68, 0.24], [1.12, 0.8, 0.3], G[4], 1).line([1.0, 0.82, 0.12], [1.15, 0.7, 0.2], G[4], 1);
  },
  // Starred: a clay star standing on its block, nothing pinned to it yet.
  starred(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0.1, 0, 1.3);
    K.box(-0.55, -0.3, 0, 1.1, 0.6, 0.32, G[5]);
    K.line([-0.25, 0.3, 0.16], [0.25, 0.3, 0.16], coral, 3);
    // Five points in the plane y = const: the back face, the sides between it and the front, then the front.
    const star = (y: number): [number, number, number][] =>
      Array.from({ length: 10 }, (_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? 0.36 : 0.85;
        return [Math.cos(a) * r, y, 1.22 - Math.sin(a) * r];
      });
    const back = star(-0.08);
    const front = star(0.08);
    const m = material(G[2], K.pal);
    back.forEach((p, i) => {
      const n = (i + 1) % back.length;
      K.poly([p, back[n] ?? p, front[n] ?? p, front[i] ?? p], m.r);
    });
    K.poly(front, m.t, G[4]);
  },
  // Shared: a mailbox with its coral flag down, nothing in it yet.
  shared(K) {
    const { g: G, coral } = K.pal;
    const m = material(G[3], K.pal);
    K.shadow(0, 0.1, 0, 1.2);
    K.box(-0.09, -0.09, 0, 0.18, 0.18, 0.95, G[6]);
    K.box(-0.75, -0.32, 0.95, 1.5, 0.64, 0.42, G[3]);
    // The round top: a half cylinder along x, drawn as its curved strips, then its front end.
    const arch = (x: number, a: number): [number, number, number] => [x, -Math.cos(a) * 0.32, 1.37 + Math.sin(a) * 0.32];
    const steps = 10;
    for (let i = 0; i < steps; i++) {
      const a0 = (i * Math.PI) / steps;
      const a1 = ((i + 1) * Math.PI) / steps;
      K.poly([arch(-0.75, a0), arch(0.75, a0), arch(0.75, a1), arch(-0.75, a1)], i < steps / 2 ? m.t : m.l);
    }
    K.poly(Array.from({ length: steps + 1 }, (_, i) => arch(0.75, (i * Math.PI) / steps)), m.r);
    K.poly([[0.75, -0.32, 0.95], [0.75, 0.32, 0.95], [0.75, 0.32, 1.37], [0.75, -0.32, 1.37]], m.r, G[4]);
    // The flag lies down along the side: no mail.
    K.line([0.1, 0.33, 1.15], [0.62, 0.33, 1.15], G[6], 2);
    K.poly([[0.42, 0.34, 1.15], [0.62, 0.34, 1.15], [0.62, 0.34, 1.33], [0.42, 0.34, 1.33]], coral);
  },
  // Recent: an hourglass, a few coral grains still falling.
  recent(K, t) {
    const { g: G, coral } = K.pal;
    const glass = material(G[0], K.pal);
    const posts = [0.6, 2.7, 4.8].map((a) => [Math.cos(a) * 0.44, Math.sin(a) * 0.44] as const);
    K.shadow(0, 0, 0, 1.0);
    K.cyl(0, 0, 0, 0.55, 0.1, G[5]);
    // Posts behind the glass first (the far side has the smaller x + y), the near one after.
    const back = posts.filter(([x, y]) => x + y < 0);
    const near = posts.filter(([x, y]) => x + y >= 0);
    for (const [x, y] of back) K.line([x, y, 0.1], [x, y, 1.5], G[6], 3);
    K.sphere(0, 0, 0.44, 0.34, glass);
    K.disc(0, 0, 0.3, 0.22, coral);
    K.sphere(0, 0, 1.15, 0.34, glass);
    // A thin stream from the neck while it runs; still, a single grain.
    const fall = t ? (t / 900) % 1 : 0.5;
    K.line([0, 0, 0.8], [0, 0, 0.8 - 0.4 * fall], coral, 1.5);
    for (const [x, y] of near) K.line([x, y, 0.1], [x, y, 1.5], G[6], 3);
    K.cyl(0, 0, 1.5, 0.55, 0.1, G[5]);
  },
  // Activity: a desk bell no one has rung yet.
  activity(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.1);
    K.cyl(0, 0, 0, 0.75, 0.14, G[6]);
    // The dome is the top half of a sphere: clip it at its own equator.
    const [, cy] = K.p(0, 0, 0.14);
    const c = K.c;
    c.save();
    c.beginPath();
    c.rect(-1e4, -1e4, 2e4, 1e4 + cy);
    c.clip();
    K.sphere(0, 0, 0.14, 0.62, G[2]);
    c.restore();
    K.cyl(0, 0, 0.74, 0.07, 0.14, G[5]);
    K.sphere(0, 0, 0.92, 0.11, coral);
  },
};

/** Draws an empty state's picture to fill w x h, standing on the box's lower part. */
// How far a scene reaches above and below its origin, in clay units (measured by emptyPictures.test.tsx), for the
// objects that would otherwise leave their slot: the box's open flaps, the easel's top and the print in front.
const REACH: Partial<Record<EmptyScene, { up: number; down: number }>> = {
  drive: { up: 2.58, down: 0 },
  whiteboards: { up: 2.53, down: 0 },
  photos: { up: 0, down: 1.28 },
};
// Pixels kept clear at the slot's edges.
const MARGIN = 2;

export function drawEmpty(ctx: CanvasRenderingContext2D, w: number, h: number, pal: ClayPalette, scene: EmptyScene, t: number): void {
  const oy = h * 0.68;
  const reach = REACH[scene];
  let s = Math.min(w / 4.6, h / 3.4);
  if (reach?.up) s = Math.min(s, (oy - MARGIN) / reach.up);
  if (reach?.down) s = Math.min(s, (h - MARGIN - oy) / reach.down);
  // Nothing found: the lantern held up, looking, drawn by the objects.
  if (scene === 'lantern') return drawObject(ctx, w, h, pal, 'lantern', t);
  SCENES[scene](new Clay(ctx, w / 2, oy, s, pal), t);
}

/** The film reel on a video that has no thumbnail yet: a spool whose holes turn slowly, and a strip of film. */
export function drawReel(ctx: CanvasRenderingContext2D, w: number, h: number, pal: ClayPalette, t: number): void {
  const G = pal.g;
  const K = new Clay(ctx, w / 2, h * 0.6, Math.min(w / 3.6, h / 2.6), pal);
  const a = t / 1400;
  K.shadow(0, 0, 0, 1.2, 0.14);
  K.cyl(-0.3, 0, 0, 0.62, 0.12, G[5], { topFill: G[4] });
  for (let i = 0; i < 5; i++) {
    const q = a + (i * Math.PI * 2) / 5;
    K.disc(-0.3 + Math.cos(q) * 0.36, Math.sin(q) * 0.36, 0.125, 0.11, G[6]);
  }
  K.disc(-0.3, 0, 0.125, 0.08, G[7]);
  K.poly([[0.25, 0.35, 0.02], [1.1, 0.0, 0.02], [1.2, 0.25, 0.02], [0.35, 0.6, 0.02]], G[6]);
  for (let i = 0; i < 5; i++) {
    const u = 0.4 + i * 0.17;
    const v = 0.33 - i * 0.07;
    K.poly([[u - 0.05, v - 0.04, 0.025], [u + 0.05, v - 0.08, 0.025], [u + 0.07, v - 0.02, 0.025], [u - 0.03, v + 0.02, 0.025]], i === 2 ? pal.coralLight : G[3]);
  }
}

/** Files dropping in: Drive's open box waits under the drop target, and sheets fall into it. */
export function drawDropBox(ctx: CanvasRenderingContext2D, w: number, h: number, pal: ClayPalette, t: number): void {
  const G = pal.g;
  const K = new Clay(ctx, w / 2, h * 0.8, Math.min(w / 6.4, h / 4.4), pal);
  SCENES.drive(K, t);
  for (let i = 0; i < 3; i++) {
    const f = t ? (t / 1800 + i / 3) % 1 : 0.3 + i * 0.2;
    const z = 3.2 - f * 2.4;
    if (z < 1.0) continue;
    const [px, py] = K.p(-0.1 + i * 0.2, 0, z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.sin(f * 6 + i) * 0.5);
    ctx.scale(1, 0.55 + Math.cos(f * 7 + i) * 0.25);
    ctx.fillStyle = G[0];
    ctx.strokeStyle = G[4];
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(-K.s * 0.32, -K.s * 0.4, K.s * 0.64, K.s * 0.8);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

/** Opening a section: its object breathes, gently, while the section's code loads. */
export function drawBreathing(ctx: CanvasRenderingContext2D, w: number, h: number, pal: ClayPalette, scene: SectionScene, t: number): void {
  const b = t ? 1 + Math.sin(t / 500) * 0.025 : 1;
  ctx.save();
  ctx.translate(w / 2, h * 0.68);
  ctx.scale(b, b);
  ctx.translate(-w / 2, -h * 0.68);
  drawEmpty(ctx, w, h, pal, scene, t);
  ctx.restore();
}
