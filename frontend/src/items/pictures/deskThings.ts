/**
 * @file deskThings.ts
 * @description The things on Home's desk that follow the day: the laptop, its screen showing what you last worked on (a page, a task list, a board, a base, photos or folders) and typing along while you type in the omnibox; the journal, shut with its pen while today's page is unwritten and open with its tally of days once it is; the tray that takes a sheet for every task done today; What's new's parcel on the sill; and the lamp, whose head turns toward the pointer and whose light pools on the desk.
 *
 * Used by: the home desk (`homeDesk.ts`).
 */
import { material, type Clay, type Point3 } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';
import type { SectionScene } from './emptyScenes';
import { WALL } from './deskWall';

/** How long after a key the laptop still types, in ms. */
export const TYPING_MS = 1800;

// The laptop's place on the desk.
const LX = -0.42;
const LY = -0.22;

/** The laptop: `work` is what its screen shows, `typing` (0 to 1, or null) how far the line being typed has come. */
export function drawLaptop(K: Clay, work: SectionScene | null, typing: number | null, lit: boolean, t: number): void {
  const { g: G, coral, coralLight } = K.pal;
  K.shadow(LX, LY, 0.14, 0.55, 0.14);
  K.box(LX - 0.38, LY - 0.26, 0.14, 0.76, 0.52, 0.035, G[5]);
  // Keys: three rows; while typing, a key goes down now and then.
  const pressed = typing !== null && t ? Math.floor(t / 90) % 24 : -1;
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < 8; i++) {
      const [kx, ky] = K.p(LX - 0.29 + i * 0.083, LY - 0.17 + r * 0.085, 0.176);
      K.c.fillStyle = r * 8 + i === pressed ? G[1] : material(G[5], K.pal).t;
      K.c.fillRect(kx - 0.025 * K.s, ky - 0.012 * K.s, 0.05 * K.s, 0.024 * K.s);
    }
  }
  K.poly([[LX - 0.1, LY + 0.1, 0.176], [LX + 0.1, LY + 0.1, 0.176], [LX + 0.1, LY + 0.22, 0.176], [LX - 0.1, LY + 0.22, 0.176]], material(G[5], K.pal).t);
  // The screen stands on the back edge, leaning back a little: S(u, v) for u along it, v up it.
  const S = (u: number, v: number): Point3 => [LX - 0.37 + u * 0.74, LY - 0.26 - v * 0.09, 0.175 + v * 0.5];
  K.poly([S(0, 0), S(1, 0), S(1, 1), S(0, 1)], G[6]);
  const I = (u: number, v: number): Point3 => S(0.05 + u * 0.9, 0.07 + v * 0.86);
  const screen = lit ? mix(G[0], coralLight, 0.08) : G[1];
  K.poly([I(0, 0), I(1, 0), I(1, 1), I(0, 1)], screen);
  const rect = (u0: number, v0: number, u1: number, v1: number, fill: string) => K.poly([I(u0, v0), I(u1, v0), I(u1, v1), I(u0, v1)], fill);
  const line = (u0: number, u1: number, v: number, color = G[4], width = 1.2) => K.line(I(u0, v), I(u1, v), color, width);
  switch (work) {
    case 'pages':
      rect(0.08, 0.78, 0.45, 0.88, G[5]);
      [0.88, 0.7, 0.8, 0.5].forEach((u, i) => line(0.08, u, 0.62 - i * 0.13));
      break;
    case 'tasks':
      for (let i = 0; i < 3; i++) {
        rect(0.08, 0.68 - i * 0.24, 0.17, 0.82 - i * 0.24, i === 0 ? coral : G[3]);
        line(0.24, 0.85 - i * 0.12, 0.75 - i * 0.24);
      }
      break;
    case 'whiteboards':
      rect(0.08, 0.5, 0.4, 0.82, mix(G[0], coralLight, 0.6));
      rect(0.58, 0.18, 0.9, 0.5, G[3]);
      K.line(I(0.4, 0.62), I(0.58, 0.38), G[5], 1.2);
      break;
    case 'bases':
      for (let i = 0; i <= 4; i++) line(0.06, 0.94, 0.12 + i * 0.19, G[3], 1);
      for (const u of [0.35, 0.65]) K.line(I(u, 0.12), I(u, 0.88), G[3], 1);
      rect(0.06, 0.69, 0.94, 0.88, G[2]);
      break;
    case 'photos':
      rect(0.08, 0.12, 0.92, 0.88, G[2]);
      K.poly([I(0.12, 0.14), I(0.42, 0.62), I(0.62, 0.3), I(0.72, 0.45), I(0.9, 0.14)], G[4]);
      K.c.fillStyle = coralLight;
      K.c.beginPath();
      K.c.arc(...K.p(...I(0.75, 0.72)), 0.04 * K.s, 0, Math.PI * 2);
      K.c.fill();
      break;
    case 'drive':
      for (const [u, v] of [[0.1, 0.5], [0.55, 0.5], [0.1, 0.1], [0.55, 0.1]] as const) {
        rect(u, v, u + 0.33, v + 0.3, G[3]);
        rect(u, v + 0.3, u + 0.14, v + 0.36, G[3]);
      }
      break;
    default:
      break;
  }
  // Typing: a field along the foot of the screen fills in, the caret blinking in coral.
  if (typing !== null) {
    rect(0.04, 0.02, 0.96, 0.16, G[0]);
    const end = 0.08 + typing * 0.78;
    line(0.08, end, 0.09, G[6], 1.4);
    if (!t || Math.floor(t / 450) % 2 === 0) K.line(I(end + 0.02, 0.04), I(end + 0.02, 0.14), coral, 1.4);
  }
  if (lit) K.glow(LX, LY - 0.3, 0.45, 0.6 * K.s, K.pal.warm, 0.1);
}

/** The journal: shut, with its pen, until today's page is written; then open, a tally of the streak on the right page. */
export function drawJournal(K: Clay, written: boolean, streak: number): void {
  const { g: G, coral } = K.pal;
  const x = -0.05;
  const y = 0.42;
  K.shadow(x, y, 0.14, 0.45, 0.14);
  if (!written) {
    K.box(x - 0.24, y - 0.17, 0.14, 0.48, 0.34, 0.06, G[3]);
    K.line([x + 0.12, y - 0.17, 0.205], [x + 0.12, y + 0.17, 0.205], G[6], 2);
    K.line([x + 0.05, y + 0.17, 0.19], [x + 0.08, y + 0.26, 0.15], coral, 2.2);
    K.line([x + 0.32, y - 0.15, 0.16], [x + 0.38, y + 0.18, 0.16], G[7], 3);
    return;
  }
  K.box(x - 0.38, y - 0.18, 0.14, 0.76, 0.36, 0.02, G[5], { flat: true });
  K.box(x - 0.36, y - 0.17, 0.16, 0.35, 0.34, 0.03, G[1]);
  K.box(x + 0.01, y - 0.17, 0.16, 0.35, 0.34, 0.03, G[0]);
  for (let i = 0; i < 4; i++) K.line([x - 0.32, y - 0.1 + i * 0.07, 0.192], [x - 0.06 - (i === 3 ? 0.1 : 0), y - 0.1 + i * 0.07, 0.192], G[4], 1);
  // One stroke for each day of the streak, in fives.
  const days = Math.min(streak, 10);
  for (let i = 0; i < days; i++) {
    const gx = x + 0.06 + (i % 5) * 0.045;
    const gy = y - 0.08 + (i >= 5 ? 0.12 : 0);
    K.line([gx, gy, 0.192], [gx + 0.01, gy + 0.08, 0.192], G[5], 1.4);
  }
  K.line([x, y - 0.17, 0.192], [x, y + 0.24, 0.15], coral, 2.2);
  K.line([x + 0.12, y + 0.12, 0.2], [x + 0.32, y - 0.02, 0.2], G[7], 2.5);
}

/** The tray of today's done tasks: a sheet for each, the newest with a coral tick. */
export function drawTray(K: Clay, done: number): void {
  const { g: G, coral } = K.pal;
  const x = 0.75;
  const y = 0.42;
  const rim = G[5];
  K.shadow(x, y, 0.14, 0.4, 0.15);
  K.box(x - 0.24, y - 0.18, 0.14, 0.48, 0.36, 0.02, rim);
  K.box(x - 0.24, y - 0.18, 0.16, 0.48, 0.02, 0.06, rim).box(x - 0.24, y - 0.18, 0.16, 0.02, 0.36, 0.06, rim);
  const n = Math.min(done, 9);
  for (let i = 0; i < n; i++) {
    const j = ((i * 53) % 9) / 9 - 0.5;
    K.box(x - 0.2 + j * 0.03, y - 0.14 - j * 0.02, 0.16 + i * 0.011, 0.4, 0.28, 0.009, i % 2 ? G[0] : G[1], { flat: true });
  }
  if (n > 0) {
    const z = 0.17 + n * 0.011;
    K.line([x - 0.06, y, z], [x - 0.02, y + 0.05, z], coral, 2).line([x - 0.02, y + 0.05, z], [x + 0.07, y - 0.06, z], coral, 2);
  }
  K.box(x - 0.24, y + 0.16, 0.16, 0.48, 0.02, 0.06, rim).box(x + 0.22, y - 0.18, 0.16, 0.02, 0.36, 0.06, rim);
}

/** Where a card lands on the tray: on top of `done` sheets. */
export function trayTop(done: number): Point3 {
  return [0.75, 0.42, 0.2 + Math.min(done, 9) * 0.011];
}

/** What's new's parcel, waiting on the windowsill with a coral string. */
export function drawParcel(K: Clay): void {
  const { g: G, coral } = K.pal;
  const x = -0.72;
  const y = WALL + 0.01;
  const z = 0.55;
  K.box(x, y, z, 0.24, 0.11, 0.15, G[2]);
  K.line([x + 0.12, y + 0.11, z], [x + 0.12, y + 0.11, z + 0.15], coral, 1.6).line([x + 0.12, y, z + 0.15], [x + 0.12, y + 0.11, z + 0.15], coral, 1.6);
  K.line([x, y + 0.055, z + 0.15], [x + 0.24, y + 0.055, z + 0.15], coral, 1.6);
}

// The lamp's foot and the top of its post.
const FOOT: Point3 = [0.88, -0.5, 0.15];
const TOP = 1.35;

/** The lamp's head for an aim from -1 (toward the window) to 1 (toward the tray). */
export function lampHead(aim: number): Point3 {
  const a = 2.33 + aim * 0.75;
  return [FOOT[0] + Math.cos(a) * 0.42, FOOT[1] + Math.sin(a) * 0.42, 1.45];
}

/** The pool of the lamp's light on the desk, under its head. */
export function drawLampPool(K: Clay, aim: number, night: boolean): void {
  const [hx, hy] = lampHead(aim);
  const [cx, cy, rx, ry] = K.ell(hx - 0.05, hy + 0.05, 0.14, 0.75);
  const c = K.c;
  const g = c.createRadialGradient(cx, cy, 0, cx, cy, rx);
  g.addColorStop(0, `rgba(${K.pal.warm},${night ? 0.22 : 0.3})`);
  g.addColorStop(1, `rgba(${K.pal.warm},0)`);
  c.save();
  c.translate(cx, cy);
  c.scale(1, ry / rx);
  c.translate(-cx, -cy);
  c.fillStyle = g;
  c.beginPath();
  c.arc(cx, cy, rx, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

/** The lamp, its head turned by `aim`; returns where its shade is on screen and how big, for a click on it. */
export function drawLamp(K: Clay, aim: number, on: boolean): { x: number; y: number; r: number } {
  const G = K.pal.g;
  const c = K.c;
  K.disc(FOOT[0], FOOT[1], FOOT[2], 0.2, material(G[6], K.pal).l);
  const head = lampHead(aim);
  K.line(FOOT, [FOOT[0], FOOT[1], TOP], G[6], 2).line([FOOT[0], FOOT[1], TOP], head, G[6], 2);
  const [lx, ly] = K.p(head[0] - 0.05, head[1] + 0.05, 1.18);
  const r = 0.3 * K.s;
  c.beginPath();
  c.moveTo(lx - r, ly);
  c.lineTo(lx - r * 0.45, ly - 0.4 * K.s);
  c.lineTo(lx + r * 0.45, ly - 0.4 * K.s);
  c.lineTo(lx + r, ly);
  c.closePath();
  c.fillStyle = material(G[5], K.pal).l;
  c.fill();
  c.beginPath();
  c.ellipse(lx, ly, r, r * 0.35, 0, 0, Math.PI * 2);
  c.fillStyle = on ? K.pal.coralLight : G[6];
  c.fill();
  return { x: lx, y: ly - 0.2 * K.s, r: r * 1.1 };
}

/** The lamp's glow, over everything once it is on. */
export function drawLampGlow(K: Clay, aim: number, night: boolean): void {
  const [hx, hy] = lampHead(aim);
  K.glow(hx - 0.05, hy + 0.05, 0.75, 2.1 * K.s, K.pal.warm, night ? 0.16 : 0.26);
}
