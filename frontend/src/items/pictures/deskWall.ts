/**
 * @file deskWall.ts
 * @description The wall behind Home's desk: the window onto the sea with the hour's sky (clouds drifting by day, a gull now and then, stars at night, the sun or the moon), the sync boat out on the water while changes go up or wait, a curtain that sways a little, the wall clock with the real time, and the pinboard holding a card for each task due today (overdue ones pinned in coral). Every part is drawn in the wall's plane (y = WALL), so it shares the desk's projection and light.
 *
 * Used by: the home desk (`homeDesk.ts`).
 */
import { material, type Clay, type Phase, type Point3 } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';
import { boatFor, drawBoat, type SyncState } from './boat';
import { dot } from '@frameer/clay/draw';

/** The wall's plane: everything on it faces the viewer's left. */
export const WALL = -0.85;
// The window's edges along the wall and up it.
const X0 = -1.1;
const X1 = 0.3;
const Z0 = 0.5;
const Z1 = 1.75;
// The sea's horizon in the window.
const HORIZON = 0.84;

const SKY: Record<Phase, number> = { morning: 0, day: 1, evening: 5, night: 7 };

const W = (x: number, z: number, out = 0): Point3 => [x, WALL + out, z];

// A circle in the wall's plane, as a polygon.
function wallCircle(K: Clay, x: number, z: number, r: number, fill: string, edge?: string, out = 0.01): void {
  const pts: Point3[] = [];
  for (let a = 0; a < Math.PI * 2; a += Math.PI / 18) pts.push(W(x + Math.cos(a) * r, z + Math.sin(a) * r, out));
  K.poly(pts, fill, edge);
}

// A soft cloud of three puffs, in screen space at a wall point.
function cloud(K: Clay, x: number, z: number, size: number, fill: string): void {
  const [cx, cy] = K.p(x, WALL, z);
  const r = size * K.s;
  const c = K.c;
  c.fillStyle = fill;
  for (const [dx, dy, k] of [[-0.9, 0.15, 0.6], [0, -0.15, 0.85], [0.9, 0.12, 0.55]] as const) {
    c.beginPath();
    c.ellipse(cx + dx * r, cy + dy * r, r * k * 1.3, r * k * 0.75, 0, 0, Math.PI * 2);
    c.fill();
  }
}

// A gull: two curved strokes, wings beating as it glides.
function gull(K: Clay, x: number, y: number, size: number, flap: number, stroke: string): void {
  const c = K.c;
  const r = size * K.s;
  c.strokeStyle = stroke;
  c.lineWidth = Math.max(1.1, r * 0.18);
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(x - r, y - r * 0.2 - flap * r * 0.5);
  c.quadraticCurveTo(x - r * 0.45, y - r * 0.55 - flap * r * 0.3, x, y);
  c.quadraticCurveTo(x + r * 0.45, y - r * 0.55 - flap * r * 0.3, x + r, y - r * 0.2 - flap * r * 0.5);
  c.stroke();
}

/** The window with the hour's sky over the sea, and the sync boat on it. `t` drives the clouds, the gull, the stars and the boat. */
export function drawWindow(K: Clay, phase: Phase, sync: SyncState, t: number): void {
  const { g: G, coral, coralLight } = K.pal;
  const c = K.c;
  const sky = G[SKY[phase]] ?? G[0];
  const frame = material(G[3], K.pal).t;
  const win: Point3[] = [W(X0, Z0), W(X1, Z0), W(X1, Z1), W(X0, Z1)];
  K.poly(win, K.grad(W(X0, Z1), W(X0, HORIZON), sky, mix(sky, G[0], phase === 'night' ? 0.12 : 0.45)), frame);
  c.save();
  K.path(win);
  c.clip();
  const night = phase === 'night';
  // The sun low in the morning and the evening, high by day; the moon at night.
  const [sx, sy] = K.p(-0.45, WALL, phase === 'day' || phase === 'night' ? 1.5 : 1.0);
  if (phase === 'morning') dot(c, sx + 0.15 * K.s, sy, 0.2 * K.s, coralLight);
  else if (phase === 'evening') dot(c, sx - 0.15 * K.s, sy, 0.22 * K.s, coral);
  else if (phase === 'day') dot(c, sx + 0.3 * K.s, sy, 0.13 * K.s, mix(G[0], coralLight, 0.35));
  else dot(c, sx + 0.25 * K.s, sy, 0.13 * K.s, G[2]);
  if (night) {
    // Stars that twinkle out of step.
    [[-0.95, 1.6], [-0.7, 1.4], [-0.25, 1.68], [0.05, 1.32], [0.2, 1.58], [-0.55, 1.7]].forEach(([x = 0, z = 0], i) => {
      const [px, py] = K.p(x, WALL, z);
      c.globalAlpha = t ? 0.35 + 0.65 * Math.abs(Math.sin(t / 1400 + i * 1.7)) : 0.8;
      dot(c, px, py, Math.max(0.8, 0.018 * K.s), G[1]);
    });
    c.globalAlpha = 1;
  } else {
    // Two clouds drifting across, the far one slower.
    const puff = phase === 'evening' ? mix(G[0], coralLight, 0.3) : G[0];
    const drift = (speed: number, offset: number) => X0 - 0.3 + (((t / speed + offset) % 1) + 1) % 1 * (X1 - X0 + 0.6);
    c.globalAlpha = 0.85;
    cloud(K, drift(90000, 0.15), 1.52, 0.09, puff);
    cloud(K, drift(60000, 0.6), 1.28, 0.07, puff);
    c.globalAlpha = 1;
    // A gull crosses now and then: six seconds in every twenty.
    const cycle = t ? (t % 20000) / 6000 : -1;
    if (cycle >= 0 && cycle < 1) {
      const gx = X0 + cycle * (X1 - X0 + 0.2) - 0.1;
      const [px, py] = K.p(gx, WALL, 1.2 + Math.sin(cycle * Math.PI * 2) * 0.08);
      gull(K, px, py, 0.07, Math.sin(t / 140), G[7]);
    }
  }
  // The sea, with a line of light that shimmers.
  const sea = mix(sky, G[night ? 8 : 4], night ? 0.35 : 0.3);
  K.poly([W(X0, Z0), W(X1, Z0), W(X1, HORIZON), W(X0, HORIZON)], sea);
  for (const [z, k] of [[0.76, 0], [0.64, 1]] as const) {
    const shift = t ? Math.sin(t / 1800 + k * 2) * 0.08 : 0;
    K.line(W(X0 + 0.2 + shift + k * 0.3, z), W(X0 + 0.6 + shift + k * 0.3, z), mix(sea, G[0], 0.4), 1);
  }
  // The boat goes out while changes go up and waits with its crate while they queue; on a problem it heels with two pages aboard.
  if (sync === 'syncing' || sync === 'pending' || sync === 'error') {
    const run = sync === 'syncing' && t ? (t % 14000) / 14000 : 0.3;
    const [bx, by] = K.p(X0 + 0.1 + run * (X1 - X0 - 0.2), WALL, HORIZON - 0.12);
    drawBoat(c, bx, by, 0.075 * K.s, boatFor(sync, phase), t, K.pal);
  }
  c.restore();
  // Mullions and the sill.
  K.line(W((X0 + X1) / 2, Z0), W((X0 + X1) / 2, Z1), frame, 2).line(W(X0, 1.15), W(X1, 1.15), frame, 2);
  K.box(X0 - 0.06, WALL, Z0 - 0.06, X1 - X0 + 0.12, 0.12, 0.06, G[3]);
}

/** The curtain at the window's left, its hem swaying a little. */
export function drawCurtain(K: Clay, t: number): void {
  const G = K.pal.g;
  const m = material(G[2], K.pal);
  const sway = t ? Math.sin(t / 2600) * 0.03 : 0;
  const top = Z1 + 0.12;
  const pts: Point3[] = [W(X0 - 0.16, top, 0.03), W(X0 + 0.2, top, 0.03)];
  // The hem: a soft wave that moves.
  for (let i = 0; i <= 6; i++) {
    const u = 1 - i / 6;
    pts.push(W(X0 - 0.16 + u * 0.36 + sway * u, Z0 + 0.02 + Math.sin(i * 1.4 + (t ? t / 900 : 0)) * 0.015, 0.03));
  }
  K.poly(pts, m.l);
  for (const x of [X0 - 0.06, X0 + 0.06]) K.line(W(x, top - 0.02, 0.035), W(x + sway * 0.6, Z0 + 0.08, 0.035), m.r, 1);
  // The rod, past the curtain on both sides.
  K.line(W(X0 - 0.24, top + 0.02, 0.03), W(X1 + 0.12, top + 0.02, 0.03), G[6], 2);
}

/** The wall clock, showing the time of `date`; the second hand is coral. */
export function drawClock(K: Clay, date: Date): void {
  const G = K.pal.g;
  const x = 0.8;
  const z = 1.88;
  const r = 0.21;
  wallCircle(K, x, z, r + 0.03, material(G[5], K.pal).l, undefined, 0.005);
  wallCircle(K, x, z, r, G[0], undefined, 0.012);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const k = i % 3 ? 0.88 : 0.8;
    K.line(W(x + Math.sin(a) * r * k, z + Math.cos(a) * r * k, 0.015), W(x + Math.sin(a) * r * 0.94, z + Math.cos(a) * r * 0.94, 0.015), G[4], 1);
  }
  const hand = (turn: number, length: number, color: string, width: number) => {
    const a = turn * Math.PI * 2;
    K.line(W(x, z, 0.02), W(x + Math.sin(a) * r * length, z + Math.cos(a) * r * length, 0.02), color, width);
  };
  const m = date.getMinutes() + date.getSeconds() / 60;
  hand(((date.getHours() % 12) + m / 60) / 12, 0.5, G[7], 2.2);
  hand(m / 60, 0.78, G[6], 1.6);
  hand(date.getSeconds() / 60, 0.85, K.pal.coral, 1);
}

/** Where the pinboard's cards are, for the cards that fly from it. */
export function cardAt(i: number): Point3 {
  const col = i % 3;
  const row = Math.floor(i / 3);
  return [0.55 + col * 0.24, WALL + 0.02, 1.42 - row * 0.3];
}

export const BOARD_CARDS = 6;

/** The pinboard and a card for each task due today: `cards` of them, the first `coralPins` pinned in coral; `arriving` (0 to 1) brings the last one in. */
export function drawPinboard(K: Clay, cards: number, coralPins: number, arriving: number): void {
  const G = K.pal.g;
  const m = material(G[3], K.pal);
  K.poly([W(0.42, 1.62), W(1.24, 1.62), W(1.24, 0.92), W(0.42, 0.92)], m.l, m.r);
  K.poly([W(0.46, 1.58, 0.008), W(1.2, 1.58, 0.008), W(1.2, 0.96, 0.008), W(0.46, 0.96, 0.008)], mix(G[2], G[3], 0.35));
  // A few pricks in the cork.
  for (const [x, z] of [[0.52, 1.5], [0.9, 1.05], [1.12, 1.33], [0.7, 1.2]] as const) {
    const [px, py] = K.p(x, WALL + 0.01, z);
    dot(K.c, px, py, 0.6, G[4]);
  }
  const shown = Math.min(cards, BOARD_CARDS);
  for (let i = 0; i < shown; i++) {
    const last = i === shown - 1;
    const k = last ? arriving : 1;
    if (k <= 0) continue;
    const [x, y, z0] = cardAt(i);
    const z = z0 + (1 - k) * 0.25;
    const tilt = ((i * 37) % 7) / 7 - 0.5;
    K.c.globalAlpha = k;
    paperCard(K, x, y, z, tilt * 0.04);
    const [px, py] = K.p(x, y + 0.01, z + 0.07);
    dot(K.c, px, py, Math.max(1.4, 0.022 * K.s), i < coralPins ? K.pal.coral : G[5]);
    K.c.globalAlpha = 1;
  }
}

/** A small index card in the wall's plane, centred on (x, z): two written lines. Also drawn mid-flight, so it takes any y. */
export function paperCard(K: Clay, x: number, y: number, z: number, tilt = 0): void {
  const G = K.pal.g;
  const w = 0.1;
  const h = 0.09;
  K.poly([[x - w, y, z + h + tilt], [x + w, y, z + h - tilt], [x + w, y, z - h - tilt], [x - w, y, z - h + tilt]], G[0], G[3]);
  K.line([x - w * 0.7, y + 0.005, z + 0.02], [x + w * 0.6, y + 0.005, z + 0.02], G[3], 1).line([x - w * 0.7, y + 0.005, z - 0.03], [x + w * 0.2, y + 0.005, z - 0.03], G[3], 1);
}
