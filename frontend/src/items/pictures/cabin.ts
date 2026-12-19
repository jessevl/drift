/**
 * @file cabin.ts
 * @description The Focus Cabin: a window seat on a rainy night, with a lighthouse far out at sea. The candle on the sill is the timer: it burns down as the session runs out and shrinks in the last minute, and the moon crosses the window with it. On a break the candle is out in a curl of smoke, the tea steams and the rain thins. Always drawn in the dark palette, like Focus.
 *
 * Used by: Pictures (the Focus screen).
 */
import { Clay, hash, type ClayPalette, type Material, type Point3 } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';
import { dot, flame } from '@frameer/clay/draw';

/** What the cabin follows. */
export interface CabinState {
  /** Time left as a share of the session, 1 at the start and 0 at the end (the candle burns down with it). */
  left: number;
  /** On a break instead of a focus session. */
  onBreak: boolean;
}

const COS30 = Math.cos(Math.PI / 6);
/** The room's depth along x and y, and the height of its walls. */
const D = 4.6;
const HW = 3.7;
// The room's screen extent in units of s around the origin: the far wall's top corner, the left wall's front edge and
// the floor's front corner. The scale and origin below keep all of it inside the box.
const ROOM_LEFT = (D + 0.5) * COS30;
// The far corner of the right-hand wall (x = D, y = -0.25) is the room's rightmost point.
const ROOM_RIGHT = (D + 0.25) * COS30;
const ROOM_TOP = HW + 0.25;
const ROOM_BOTTOM = D + 0.22;
/** The last minute of a 25-minute session, when the flame gutters. */
const LAST_MINUTE = 1 / 25;

// The window in the back wall: its glass, and the horizon a third of the way up.
const X1 = 1.05;
const X2 = 3.25;
const Z1 = 1.6;
const Z2 = 3.3;
const GY = -0.2;
const HZ = Z1 + 0.3 * (Z2 - Z1);

// The room's own material: a softer top and a deeper right face than the kit's, so the walls and the seat read as one dim room.
const room = (c: string): Material => ({ t: mix(c, '#FFFFFF', 0.13), l: c, r: mix(c, '#000000', 0.32), e: mix(c, '#FFFFFF', 0.2) });

/** "r,g,b" of a hex color, for gradients that fade it out; the fallback covers a palette that is not hex. */
function rgbOf(hex: string, fallback: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return fallback;
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
}

interface Tones {
  wax: string;
  moon: string;
  rain: string;
  drop: string;
  muted: string;
}

// The creams of the night (wax, moonlight, rain) come from the palette, so the cabin has no colors of its own.
function tones(pal: ClayPalette): Tones {
  const wax = mix(mix(pal.coralLight, pal.g[0], 0.5), '#FFFFFF', 0.7);
  const moon = mix(wax, '#FFFFFF', 0.3);
  return { wax, moon, rain: mix(moon, pal.g[0], 0.27), drop: mix(moon, pal.g[0], 0.13), muted: mix(pal.coral, pal.g[3], 0.55) };
}

/** A wisp of smoke or steam rising from (x, y), n points three pixels apart. */
function wisp(c: CanvasRenderingContext2D, x: number, y: number, n: number, sway: number, freq: number, phase: number): void {
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const px = x + Math.sin(i * freq + phase) * sway;
    const py = y - i * 3;
    if (i) c.lineTo(px, py);
    else c.moveTo(px, py);
  }
  c.stroke();
}

/** The window: a deep recess onto the sea, the moon that crosses it with the session, a lighthouse, rain on the glass. */
function drawWindow(K: Clay, w: number, h: number, tt: number, tone: Tones, left: number, onBreak: boolean): void {
  const { c, s, pal } = K;
  const G = pal.g;
  const glass: Point3[] = [[X1, GY, Z1], [X2, GY, Z1], [X2, GY, Z2], [X1, GY, Z2]];
  K.path(glass);
  c.save();
  c.clip();
  const [, ty] = K.p(X1, GY, Z2);
  const [, by] = K.p(X2, GY, Z1);
  const sky = c.createLinearGradient(0, ty, 0, by);
  sky.addColorStop(0, G[8]);
  sky.addColorStop(1, G[5]);
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  c.fillStyle = tone.moon;
  for (let i = 0; i < 22; i++) {
    const [sx, sy] = K.p(X1 + hash(i) * (X2 - X1), GY, HZ + (0.2 + hash(i * 3) * 0.8) * (Z2 - HZ));
    c.globalAlpha = 0.2 + hash(i * 7) * 0.4;
    c.fillRect(sx, sy, 1.2, 1.2);
  }
  c.globalAlpha = 1;
  // The moon rises and sets across the glass as the session runs; on a break it rests at the top.
  const p = onBreak ? 0.5 : 1 - left;
  const mx = X1 + (0.12 + 0.62 * p) * (X2 - X1);
  const mz = HZ + (0.45 + 0.35 * Math.sin(Math.PI * p)) * (Z2 - HZ);
  K.glow(mx, GY, mz, s, rgbOf(tone.moon, pal.warm), 0.1);
  const [mpx, mpy] = K.p(mx, GY, mz);
  dot(c, mpx, mpy, 0.16 * s, tone.moon);
  K.poly([[X1, GY, Z1], [X2, GY, Z1], [X2, GY, HZ], [X1, GY, HZ]], mix(G[8], '#000000', 0.3));
  c.fillStyle = tone.moon;
  for (let i = 0; i < 6; i++) {
    const [rx, ry] = K.p(mx + (hash(i) - 0.5) * 0.2, GY, HZ - 0.06 - i * 0.07);
    c.globalAlpha = 0.25 - i * 0.03;
    c.fillRect(rx - 3 + Math.sin(tt * 2 + i) * 1.5, ry, 6 - i * 0.6, 1);
  }
  c.globalAlpha = 1;

  // Lighthouse: the beam sweeps every 8 s; the lamp flashes coral when it faces you.
  const lu = X1 + 0.82 * (X2 - X1);
  K.poly([[lu - 0.04, GY, HZ], [lu + 0.04, GY, HZ], [lu + 0.025, GY, HZ + 0.26], [lu - 0.025, GY, HZ + 0.26]], G[1]);
  const [lhx, lhy] = K.p(lu, GY, HZ + 0.3);
  const a = (tt / 8) * Math.PI * 2;
  const face = Math.max(0, Math.sin(a));
  const len = Math.cos(a) * (X2 - X1) * 0.8 * s;
  c.save();
  c.globalCompositeOperation = 'screen';
  c.beginPath();
  c.moveTo(lhx, lhy);
  c.lineTo(lhx + len, lhy - 6);
  c.lineTo(lhx + len, lhy + 4);
  c.closePath();
  c.fillStyle = tone.moon;
  c.globalAlpha = 0.07 + 0.08 * (1 - face);
  c.fill();
  c.restore();
  dot(c, lhx, lhy, 1.6 + face * 2.4, face > 0.7 ? pal.coral : tone.wax);

  // Rain streaks and drops running down the glass; a break thins and slows it.
  const n = onBreak ? 26 : 64;
  const sp = onBreak ? 0.25 : 0.6;
  const [lx] = K.p(X1, GY, Z2);
  const [rx] = K.p(X2, GY, Z1);
  c.strokeStyle = tone.rain;
  c.lineWidth = 1;
  c.globalAlpha = 0.3;
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const x = lx - 30 + ((hash(i) + tt * sp * 0.25) % 1) * (rx - lx + 40);
    const y = ty - 20 + ((hash(i * 9) + tt * sp) % 1) * (by - ty + 40);
    c.moveTo(x, y);
    c.lineTo(x - 2, y + 9);
  }
  c.stroke();
  c.globalAlpha = 0.22;
  for (let i = 0; i < 16; i++) {
    const [dx, dy] = K.p(X1 + hash(i * 5) * (X2 - X1), GY, Z2 - ((hash(i * 11) + tt * 0.015 * (1 + (i % 3))) % 1) * (Z2 - Z1));
    dot(c, dx, dy, 1.4 + hash(i) * 1.2, tone.drop);
  }
  c.globalAlpha = 1;
  c.restore();

  // The recess, the frame with its mullion and transom, and the moonlight it lays on the floor.
  K.poly([[X1, -0.25, Z1], [X1, 0, Z1], [X1, 0, Z2], [X1, -0.25, Z2]], G[4]);
  K.poly([[X1, -0.25, Z1], [X2, -0.25, Z1], [X2, 0, Z1], [X1, 0, Z1]], G[2]);
  const fr = room(G[1]).t;
  c.lineWidth = Math.max(3, 0.08 * s);
  c.strokeStyle = fr;
  c.lineJoin = 'round';
  K.path(glass);
  c.stroke();
  const bar = Math.max(2, 0.05 * s);
  K.line([(X1 + X2) / 2, GY, Z1], [(X1 + X2) / 2, GY, Z2], fr, bar).line([X1, GY, Z1 + 0.58 * (Z2 - Z1)], [X2, GY, Z1 + 0.58 * (Z2 - Z1)], fr, bar);
  K.path([[X1, 0.5, 0.01], [X2, 0.5, 0.01], [X2 + 1.1, 2.4, 0.01], [X1 + 1.1, 2.4, 0.01]]);
  c.fillStyle = tone.moon;
  c.globalAlpha = 0.04;
  c.fill();
  c.globalAlpha = 1;
}

/** Draws the cabin to fill w x h. `t` is the loop's clock in ms, 0 for a still frame (no rain movement, no flicker). */
export function drawCabin(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, pal: ClayPalette, state: CabinState): void {
  const G = pal.g;
  const c = ctx;
  const tone = tones(pal);
  const still = t === 0;
  const tt = t / 1000;
  const left = Math.max(0, Math.min(1, state.left));
  const { onBreak } = state;
  // No background of its own: the Focus screen's dark shows around the room, and the screen fades the edges (.focus-cabin).

  // The room fills its box, centered: the Focus screen gives it its own area, so nothing has to stay clear of it.
  // The width and the height both cap the scale, so the whole room stays inside.
  const s = Math.min((w * 0.88) / (ROOM_LEFT + ROOM_RIGHT), (h * 0.9) / (ROOM_TOP + ROOM_BOTTOM));
  if (s <= 0) return;
  const ox = w / 2 - ((ROOM_RIGHT - ROOM_LEFT) / 2) * s;
  const oy = h / 2 - ((ROOM_BOTTOM - ROOM_TOP) / 2) * s;
  const K = new Clay(c, ox, oy, s, pal);
  // These shadows are tuned without the kit's dark-mode boost.
  const shadow = (x: number, y: number, z: number, r: number, a: number) => K.shadow(x, y, z, r, a / (pal.dark ? 2.2 : 1));

  // Floor with planks, and a round rug.
  K.box(0, 0, -0.22, D, D, 0.22, room(G[5]), { flat: true });
  for (let y = 0.38; y < D; y += 0.38) K.line([0, y, 0], [D, y, 0], G[6], 1);
  K.disc(2.45, 2.75, 0.01, 1.3, G[6]);
  for (const r of [1.15, 0.85, 0.55]) K.ring(2.45, 2.75, 0.012, r, G[4], 1.2, 0.55);
  // Walls with a wainscot and a soft shadow where they meet the floor.
  K.box(-0.25, -0.25, 0, 0.25, D + 0.25, HW, room(G[3]), { flat: true });
  K.box(0, -0.25, 0, D, 0.25, HW, room(G[3]), { flat: true });
  K.poly([[0, 0, 0], [D, 0, 0], [D, 0, 1.05], [0, 0, 1.05]], G[4]);
  K.poly([[0, 0, 0], [0, D, 0], [0, D, 1.05], [0, 0, 1.05]], mix(G[4], '#000000', 0.25));
  for (let u = 0.3; u < D; u += 0.3) {
    K.line([u, 0, 0], [u, 0, 1.05], G[5], 1);
    K.line([0, u, 0], [0, u, 1.05], G[6], 1);
  }
  K.line([0, 0, 1.06], [D, 0, 1.06], G[1], 2).line([0, 0, 1.06], [0, D, 1.06], G[2], 2);
  const skirting: [Point3, Point3, Point3][] = [
    [[0, 0, 0], [D, 0, 0], [0, 0.55, 0]],
    [[0, 0, 0], [0, D, 0], [0.55, 0, 0]],
  ];
  for (const [a, b, n] of skirting) {
    const a2: Point3 = [a[0] + n[0], a[1] + n[1], 0];
    K.path([a, b, [b[0] + n[0], b[1] + n[1], 0], a2]);
    c.fillStyle = K.grad(a, a2, `rgba(${pal.shade},.35)`, `rgba(${pal.shade},0)`);
    c.fill();
  }

  drawWindow(K, w, h, tt, tone, left, onBreak);

  // A picture on the left wall.
  K.poly([[0, 2.55, 1.7], [0, 3.55, 1.7], [0, 3.55, 2.55], [0, 2.55, 2.55]], G[2]);
  K.poly([[0, 2.65, 1.8], [0, 3.45, 1.8], [0, 3.45, 2.45], [0, 2.65, 2.45]], G[6]);
  const [px, py] = K.p(0, 3.15, 2.25);
  dot(c, px, py, 0.08 * s, G[2]);
  K.line([0, 2.7, 1.95], [0, 3.4, 1.95], G[4], 1.2);

  // Window seat, cushions, the knitted blanket with its muted coral stripe.
  shadow(2.15, 0.75, 0, 1.6, 0.4);
  K.box(0.75, 0, 0, 2.8, 1.15, 0.85, room(G[4]));
  K.line([0.75, 1.15, 0.42], [3.55, 1.15, 0.42], G[5], 1).line([2.15, 1.15, 0], [2.15, 1.15, 0.85], G[5], 1);
  K.box(0.82, 0.05, 0.85, 2.66, 1.02, 0.16, room(G[2]));
  K.box(0.95, 0.04, 1.01, 0.62, 0.24, 0.46, room(G[1]));
  K.box(2.85, 0.04, 1.01, 0.55, 0.22, 0.4, room(G[2]));
  K.poly([[1.85, 0.55, 1.02], [2.95, 0.55, 1.02], [2.95, 1.19, 1.02], [1.85, 1.19, 1.02]], G[1]);
  K.poly([[1.85, 1.19, 1.02], [2.95, 1.19, 1.02], [2.95, 1.19, 0.12], [1.85, 1.19, 0.12]], K.grad([0, 1.19, 1.02], [0, 1.19, 0.12], G[1], G[3]));
  c.strokeStyle = `rgba(${pal.shade},.18)`;
  c.lineWidth = 1;
  for (let z = 0.95; z > 0.15; z -= 0.1) {
    c.beginPath();
    for (let u = 0; u <= 22; u++) {
      const [a1, b1] = K.p(1.85 + u * 0.05, 1.19, z - (u % 2) * 0.04);
      if (u) c.lineTo(a1, b1);
      else c.moveTo(a1, b1);
    }
    c.stroke();
  }
  K.poly([[1.85, 1.19, 0.32], [2.95, 1.19, 0.32], [2.95, 1.19, 0.22], [1.85, 1.19, 0.22]], tone.muted);

  // Sill with the candle, the books and the tea. The candle's height is the time left.
  K.box(0.95, 0, 1.48, 2.4, 0.44, 0.1, room(G[2]));
  const ch = onBreak ? 0.28 : 0.14 + left * 0.5;
  shadow(1.45, 0.22, 1.58, 0.3, 0.35);
  K.disc(1.45, 0.22, 1.58, 0.17, G[5]).ring(1.45, 0.22, 1.585, 0.17, G[3], 1);
  K.cyl(1.45, 0.22, 1.59, 0.08, ch, room(tone.wax));
  const [fx, fy] = K.p(1.45, 0.22, 1.59 + ch);
  if (!onBreak) flame(c, fx, fy - 1, Math.max(8, 0.3 * s) * (left < LAST_MINUTE ? 0.7 : 1), t, pal);
  else {
    c.strokeStyle = tone.rain;
    c.lineWidth = 1.2;
    c.globalAlpha = 0.45;
    wisp(c, fx, fy - 2, 12, 3, 0.8, tt * 2);
    c.globalAlpha = 1;
  }
  // Two closed books, the resting stack (it added one per ticked subtask; the cabin is not told those).
  const books = [G[1], G[3]] as const;
  books.forEach((color, i) => K.box(2.0 + (i % 2) * 0.06, 0.06 + (i % 2) * 0.03, 1.58 + i * 0.09, 0.55 - i * 0.04, 0.3, 0.08, room(color)));
  shadow(2.95, 0.24, 1.58, 0.25, 0.35);
  K.cyl(2.95, 0.24, 1.58, 0.14, 0.26, room(G[0]), { topFill: mix(G[6], pal.coral, 0.06) });
  const [hx, hy] = K.p(3.12, 0.3, 1.72);
  c.beginPath();
  c.ellipse(hx + 2, hy, 0.06 * s, 0.08 * s, 0, -Math.PI / 2, Math.PI / 2);
  c.strokeStyle = room(G[0]).r;
  c.lineWidth = 2;
  c.stroke();
  // The tea steams on a break, and in a still frame, where the flame alone would not say the room is warm.
  if (onBreak || still) {
    const [sx, sy] = K.p(2.95, 0.24, 1.88);
    c.strokeStyle = tone.drop;
    c.lineWidth = 1.4;
    c.globalAlpha = 0.35;
    for (let k = 0; k < 2; k++) wisp(c, sx - 3 + k * 6, sy, 10, 2.5, 0.7, tt * 1.6 + k);
    c.globalAlpha = 1;
  }

  // A floor cushion on the rug, and the hanging plant in front of the left wall.
  shadow(3.3, 3.0, 0, 0.7, 0.45);
  K.cyl(3.3, 3.0, 0, 0.48, 0.38, room(G[3]), { topFill: room(G[2]).t });
  K.ring(3.3, 3.0, 0.38, 0.3, G[3], 1, 0.8);
  K.line([0.6, 1.9, HW], [0.6, 1.9, 2.75], G[2], 1);
  K.cyl(0.6, 1.9, 2.45, 0.21, 0.3, room(G[4]));
  const leaves: readonly (readonly [number, number, number, number, 0 | 1 | 2])[] = [
    [0.6, 1.9, 2.8, 0.15, 1],
    [0.75, 2.05, 2.72, 0.12, 2],
    [0.45, 2.0, 2.7, 0.12, 0],
    [0.72, 2.12, 2.45, 0.09, 1],
    [0.74, 2.16, 2.2, 0.08, 2],
    [0.48, 2.08, 2.38, 0.08, 1],
    [0.46, 2.1, 2.12, 0.07, 0],
    [0.76, 2.2, 1.98, 0.06, 1],
  ];
  for (const [x, y, z, r, i] of leaves) K.sphere(x, y, z, r, room(G[i]));

  // Candlelight warms the room while the candle burns.
  if (!onBreak) {
    const fl = still ? 1 : 0.9 + Math.sin(t / 110) * 0.05 + Math.sin(t / 37) * 0.03;
    const glow = rgbOf(pal.coral, pal.warm);
    c.save();
    c.globalCompositeOperation = 'screen';
    const g = c.createRadialGradient(fx, fy - 6, 0, fx, fy - 6, 8 * s);
    g.addColorStop(0, `rgba(${glow},${0.3 * fl})`);
    g.addColorStop(0.3, `rgba(${glow},${0.09 * fl})`);
    g.addColorStop(1, `rgba(${glow},0)`);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.restore();
  }
}
