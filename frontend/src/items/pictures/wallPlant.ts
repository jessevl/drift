/**
 * @file wallPlant.ts
 * @description The plant on a plank left of Home's window: a small trailing plant whose vines spill over the plank's edge. Thirsty, its leaves pale and hang and its soil dries, and at its thirstiest a leaf lies on the desk; it never dies. Watered, a can comes in over the pot and tips, drops fall, and the leaves lift again. It asks only by drooping: no coral, since a picture is never a control.
 *
 * Used by: the home desk (`homeDesk.ts`).
 */
import { material, type Clay } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';
import { WALL } from './deskWall';

/** The plant's thirst, kept by the canvas between frames. */
export interface PlantLive {
  /** 0 just watered, 1 as thirsty as it gets. */
  thirst: number;
  /** The thirst before the last watering, and when that was (`performance.now()`, 0 for not this visit). */
  from: number;
  wateredAt: number;
}

export const WATER_MS = 2300;

// Where the plank is along the wall, and how far out from it the pot stands.
const PX = -1.68;
const Y = WALL + 0.15;
const PLANK = 1.0;

const ease = (k: number) => 1 - (1 - k) * (1 - k);
const clamp = (k: number) => Math.max(0, Math.min(1, k));

const pouring = (p: PlantLive, now: number, reduced: boolean) => !reduced && p.wateredAt > 0 && now - p.wateredAt < WATER_MS;

/** The thirst shown now: while it is watered it eases back to fresh; with reduced motion at once. */
export function shownThirst(p: PlantLive, now: number, reduced: boolean): number {
  if (!pouring(p, now, reduced)) return p.thirst;
  return p.thirst + (p.from - p.thirst) * (1 - ease(clamp((now - p.wateredAt - 600) / 1400)));
}

// A pointed heart of a leaf in screen space, its stalk end at (x, y), turned `a` radians clockwise from straight up. The fine edge keeps overlapping leaves apart.
function leaf(c: CanvasRenderingContext2D, x: number, y: number, L: number, a: number, fill: string, vein: string, edge: string): void {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(-0.62 * L, -0.08 * L, -0.5 * L, -0.7 * L, 0, -L);
  c.bezierCurveTo(0.5 * L, -0.7 * L, 0.62 * L, -0.08 * L, 0, 0);
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = edge;
  c.lineWidth = Math.max(0.5, L * 0.035);
  c.stroke();
  c.beginPath();
  c.moveTo(0, -0.08 * L);
  c.lineTo(0, -0.78 * L);
  c.strokeStyle = vein;
  c.lineWidth = Math.max(0.6, L * 0.06);
  c.stroke();
  c.restore();
}

/** Draws the plank and the plant; returns where it can be clicked and whether it is still moving. */
export function drawWallPlant(K: Clay, p: PlantLive, now: number, t: number, reduced: boolean): { x: number; y: number; r: number; moving: boolean } {
  const G = K.pal.g;
  const c = K.c;
  const s = K.s;
  const th = shownThirst(p, now, reduced);
  const sway = t ? Math.sin(t / 2300) : 0;

  // The plank on two brackets, and the pot standing on it.
  for (const dx of [-0.26, 0.26]) K.poly([[PX + dx, WALL, PLANK], [PX + dx, WALL + 0.22, PLANK], [PX + dx, WALL, PLANK - 0.17]], G[5]);
  K.box(PX - 0.4, WALL, PLANK, 0.8, 0.28, 0.055, material(G[3], K.pal));
  const zPot = PLANK + 0.055;
  const potH = 0.18;
  const r = 0.14;
  K.shadow(PX, Y, zPot, 0.18, 0.14);
  K.cyl(PX, Y, zPot, r, potH, G[5], { topFill: mix(G[7], G[4], th * 0.75) });
  K.ring(PX, Y, zPot + potH, r, material(G[5], K.pal).t, 1.4);

  // Leaves a step off the background in either theme: deep and lifted when fresh, dull, pale and hanging when thirsty.
  const fresh = K.pal.dark ? mix(G[1], G[2], 0.3) : mix(G[5], G[6], 0.35);
  const fill = mix(fresh, G[3], th * 0.65);
  const vein = mix(fill, G[0], 0.4);
  const edge = mix(fill, G[8], 0.3);
  const [tx, ty] = K.p(PX, Y, zPot + potH);
  // Two vines spilling over the rim, either side.
  const vines = [
    { x: -0.8, y: 0.05, n: 4, out: -1 },
    { x: 0.85, y: 0.15, n: 5, out: 1 },
  ];
  vines.forEach((v, k) => {
    const seg = 0.11 * s;
    const pts: [number, number][] = [];
    for (let i = 0; i <= v.n; i++) {
      const u = i / v.n;
      const bow = v.out * (1 - th * 0.5) * Math.sin(u * 1.6) * 0.1 * s;
      const swayX = sway * u * u * 0.04 * s * (k % 2 ? 1 : -1);
      pts.push([tx + v.x * r * s * 1.22 + bow + swayX, ty + v.y * r * s * 0.7 + seg * i * (1 - th * 0.08)]);
    }
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.strokeStyle = mix(fill, G[6], 0.3);
    c.lineWidth = Math.max(0.9, 0.014 * s);
    c.stroke();
    pts.forEach(([x, y], i) => {
      if (i === 0) return;
      const side = i % 2 ? 1 : -1;
      const L = (0.17 - 0.05 * (i / v.n)) * s * (1 - th * 0.12);
      leaf(c, x, y, L, side * (1.15 + th * 1.5) + (t ? Math.sin(t / 1900 + i + k) * 0.06 : 0), fill, vein, edge);
    });
  });
  // A small crown standing up out of the pot, falling open when thirsty.
  [-0.95, -0.35, 0.25, 0.85].forEach((base, i) => {
    const a = base + Math.sign(base) * th * 1.1 + (t ? Math.sin(t / 2100 + i) * 0.04 : 0);
    const L = (i % 2 ? 0.2 : 0.23) * s * (1 - th * 0.12);
    leaf(c, tx + Math.sin(a) * 0.03 * s, ty - Math.cos(a) * 0.015 * s, L, a, mix(fill, K.pal.dark ? G[0] : G[4], 0.15), vein, edge);
  });

  const moving = pouring(p, now, reduced);
  if (moving) drawCan(K, tx, ty, now - p.wateredAt, t);
  return { x: tx, y: ty + 0.15 * s, r: 0.45 * s, moving };
}

// The watering can comes in over the pot, tips, pours, and goes again; `dt` is the time since the click.
function drawCan(K: Clay, tx: number, ty: number, dt: number, t: number): void {
  const G = K.pal.g;
  const c = K.c;
  const s = K.s;
  const inK = ease(clamp(dt / 400));
  const outK = clamp((dt - 1850) / 450);
  const tilt = -0.65 * ease(clamp((dt - 250) / 350)) * (1 - outK);
  const cx = tx + 0.33 * s + (1 - inK) * 0.2 * s + outK * 0.15 * s;
  const cy = ty - 0.24 * s;
  const m = material(K.pal.dark ? G[1] : G[5], K.pal);
  const bw = 0.24 * s;
  const bh = 0.18 * s;
  c.save();
  c.globalAlpha = Math.min(inK, 1 - outK);
  c.translate(cx, cy);
  c.rotate(tilt);
  // The handle, the spout and its rose, the body.
  c.strokeStyle = m.r;
  c.lineWidth = Math.max(1.4, 0.022 * s);
  c.beginPath();
  c.arc(bw * 0.15, -bh * 0.5, bh * 0.55, Math.PI * 1.05, Math.PI * 1.95);
  c.stroke();
  c.beginPath();
  c.moveTo(-bw * 0.45, bh * 0.25);
  c.lineTo(-bw * 1.1, -bh * 0.55);
  c.lineWidth = Math.max(1.6, 0.03 * s);
  c.stroke();
  c.fillStyle = m.l;
  c.beginPath();
  c.ellipse(-bw * 1.12, -bh * 0.58, 0.025 * s, 0.035 * s, -0.7, 0, Math.PI * 2);
  c.fill();
  const g = c.createLinearGradient(-bw / 2, 0, bw / 2, 0);
  g.addColorStop(0, m.l);
  g.addColorStop(1, m.r);
  c.fillStyle = g;
  c.beginPath();
  c.roundRect(-bw / 2, -bh / 2, bw, bh, 0.03 * s);
  c.fill();
  c.restore();
  if (dt <= 550 || dt >= 1900) return;
  // Drops from the rose to the soil while it pours.
  const lx = -bw * 1.12;
  const ly = -bh * 0.58;
  const rx = cx + lx * Math.cos(tilt) - ly * Math.sin(tilt);
  const ry = cy + lx * Math.sin(tilt) + ly * Math.cos(tilt);
  c.fillStyle = K.pal.dark ? G[0] : G[4];
  for (let i = 0; i < 7; i++) {
    const u = (((t / 420 + i / 7) % 1) + 1) % 1;
    c.globalAlpha = 0.85 * (1 - u * 0.4);
    c.beginPath();
    c.ellipse(rx + (tx + ((i % 3) - 1) * 0.03 * s - rx) * u, ry + (ty - 0.02 * s - ry) * u * u, 0.012 * s, 0.02 * s, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.globalAlpha = 1;
}

/** A leaf dropped on the desk below the plank once the plant is very thirsty; drawn over the desk top. */
export function drawFallenLeaf(K: Clay, p: PlantLive, now: number, reduced: boolean): void {
  if (shownThirst(p, now, reduced) < 0.8) return;
  const G = K.pal.g;
  const light = !K.pal.dark;
  const [x, y] = K.p(-1.12, -0.12, 0.142);
  const c = K.c;
  c.save();
  c.translate(x, y);
  c.scale(1, 0.55);
  leaf(c, 0, 0, 0.14 * K.s, 2.2, light ? G[5] : G[2], light ? G[4] : G[3], light ? G[6] : G[1]);
  c.restore();
}
