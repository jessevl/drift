/**
 * @file desk.ts
 * @description The greeting desk's props: small things on the desk that change with the day (a daily one, a mug, one for the weekday; books, a blanket and a candle late at night). The desk itself is drawn by `homeDesk.ts`.
 *
 * Used by: the home desk.
 */
import { material, type Clay, type Phase } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';
import { dot, flame, steam } from '@frameer/clay/draw';

export type PropName = 'mug' | 'coffeePot' | 'teapot' | 'laptop' | 'plate' | 'plant' | 'books' | 'glasses' | 'tulips' | 'blanket' | 'candle';

type Prop = (K: Clay, x: number, y: number, t: number, o: { steam: boolean }) => void;

// Each prop stands on the desk top (z = 0.14) at (x, y).
export const PROPS: Record<PropName, Prop> = {
  mug(K, x, y, t, o) {
    const G = K.pal.g;
    K.shadow(x, y, 0.14, 0.3, 0.18);
    K.cyl(x, y, 0.14, 0.17, 0.3, G[2], { topFill: G[6] });
    const [hx, hy] = K.p(x + 0.17, y + 0.06, 0.3);
    K.c.beginPath();
    K.c.ellipse(hx + 1, hy, 0.05 * K.s, 0.07 * K.s, 0, -Math.PI / 2, Math.PI / 2);
    K.c.strokeStyle = material(G[2], K.pal).r;
    K.c.lineWidth = 1.5;
    K.c.stroke();
    if (o.steam) steam(K, x, y, 0.5, t);
  },
  coffeePot(K, x, y) {
    const G = K.pal.g;
    K.shadow(x, y, 0.14, 0.35, 0.18);
    K.cyl(x, y, 0.14, 0.2, 0.5, G[6], { topFill: G[7] });
    K.cyl(x, y, 0.64, 0.12, 0.1, G[5]);
    K.line([x - 0.15, y + 0.15, 0.55], [x - 0.3, y + 0.3, 0.68], G[6], 2.5);
    const [a, b] = K.p(x + 0.2, y, 0.45);
    K.c.beginPath();
    K.c.ellipse(a + 2, b, 0.06 * K.s, 0.12 * K.s, 0, -Math.PI / 2, Math.PI / 2);
    K.c.strokeStyle = G[6];
    K.c.lineWidth = 2;
    K.c.stroke();
  },
  teapot(K, x, y) {
    const G = K.pal.g;
    K.shadow(x, y, 0.14, 0.4, 0.18);
    K.sphere(x, y, 0.38, 0.26, G[1]);
    K.line([x - 0.18, y + 0.2, 0.36], [x - 0.36, y + 0.38, 0.5], G[2], 3);
    K.sphere(x, y, 0.66, 0.07, G[3]);
    const [a, b] = K.p(x + 0.22, y - 0.05, 0.42);
    K.c.beginPath();
    K.c.ellipse(a + 2, b, 0.07 * K.s, 0.1 * K.s, 0, -Math.PI / 2, Math.PI / 2);
    K.c.strokeStyle = G[3];
    K.c.lineWidth = 2;
    K.c.stroke();
  },
  laptop(K, x, y) {
    const G = K.pal.g;
    K.shadow(x, y, 0.14, 0.5, 0.15);
    K.box(x - 0.42, y - 0.3, 0.14, 0.84, 0.6, 0.05, G[4]);
    K.box(x - 0.42, y - 0.3, 0.19, 0.84, 0.6, 0.03, G[3]);
    const [a, b] = K.p(x, y, 0.23);
    dot(K.c, a, b, Math.max(1, 0.03 * K.s), G[2]);
  },
  plate(K, x, y) {
    const G = K.pal.g;
    K.shadow(x, y, 0.14, 0.35, 0.14);
    K.disc(x, y, 0.15, 0.3, G[0]).ring(x, y, 0.155, 0.22, G[2], 1);
    [[-0.12, 0.05], [0, 0], [0.12, -0.05]].forEach(([dx = 0, dy = 0], i) => K.sphere(x + dx, y + dy, 0.22, i === 1 ? 0.09 : 0.07, mix(K.pal.coralLight, G[3], 0.55)));
  },
  plant(K, x, y, t) {
    const G = K.pal.g;
    K.shadow(x, y, 0.14, 0.3, 0.16);
    K.cyl(x, y, 0.14, 0.15, 0.22, G[5]);
    // The leaves sway a little, the top ones most.
    const sway = t ? Math.sin(t / 1700) * 0.025 : 0;
    for (const [a, b, c, r] of [[0, 0, 0.5, 0.13], [0.1, 0.1, 0.42, 0.1], [-0.1, 0.08, 0.45, 0.1], [0.04, -0.06, 0.62, 0.09]] as const) K.sphere(x + a + sway * (c - 0.3) * 2, y + b - sway * (c - 0.3), c, r, G[3]);
  },
  books(K, x, y) {
    const G = K.pal.g;
    K.shadow(x, y, 0.14, 0.4, 0.15);
    ([[G[4], 0], [G[1], 0.04], [G[6], -0.03]] as const).forEach(([c, d], i) => K.box(x - 0.3 + d, y - 0.2 - d, 0.14 + i * 0.09, 0.6 - i * 0.06, 0.4, 0.09, c));
  },
  glasses(K, x, y, t, o) {
    PROPS.books(K, x, y, t, o);
    for (const dx of [-0.13, 0.13]) K.ring(x + dx, y, 0.42, 0.1, K.pal.g[7], 1.4);
    K.line([x - 0.03, y, 0.42], [x + 0.03, y, 0.42], K.pal.g[7], 1.4);
  },
  tulips(K, x, y) {
    const G = K.pal.g;
    K.shadow(x, y, 0.14, 0.25, 0.16);
    K.cyl(x, y, 0.14, 0.12, 0.4, G[1], { topFill: G[3] });
    for (const [a, b, z] of [[-0.12, 0.05, 0.95], [0.1, 0.02, 1.02], [0.0, -0.05, 1.1]] as const) {
      K.line([x, y, 0.54], [x + a, y + b, z], G[5], 1.4);
      const [px, py] = K.p(x + a, y + b, z);
      K.c.beginPath();
      K.c.ellipse(px, py, 0.07 * K.s, 0.1 * K.s, 0, 0, Math.PI * 2);
      K.c.fillStyle = K.pal.coral;
      K.c.fill();
    }
  },
  // A folded blanket, two layers with a ribbed edge: the late-night prop.
  blanket(K, x, y) {
    const G = K.pal.g;
    const m = material(G[3], K.pal);
    K.shadow(x, y, 0.14, 0.5, 0.18);
    K.box(x - 0.38, y - 0.26, 0.14, 0.76, 0.52, 0.11, G[3]);
    K.box(x - 0.34, y - 0.24, 0.25, 0.7, 0.48, 0.1, G[2]);
    for (let i = 1; i < 6; i++) K.line([x - 0.34 + i * 0.117, y + 0.24, 0.255], [x - 0.34 + i * 0.117, y + 0.24, 0.345], m.r, 0.8);
    K.line([x - 0.34, y + 0.1, 0.352], [x + 0.36, y + 0.1, 0.352], K.pal.coralLight, 1.2);
  },
  candle(K, x, y, t) {
    K.shadow(x, y, 0.14, 0.2, 0.16);
    K.disc(x, y, 0.15, 0.13, K.pal.g[5]);
    K.cyl(x, y, 0.15, 0.06, 0.32, K.pal.g[0]);
    const [fx, fy] = K.p(x, y, 0.47);
    flame(K.c, fx, fy, Math.max(5, 0.22 * K.s), t, K.pal);
    K.glow(x, y, 0.6, 1.4 * K.s, K.pal.warm, 0.25);
  },
};

const WEEKDAY: readonly PropName[] = ['teapot', 'coffeePot', 'glasses', 'plate', 'laptop', 'tulips', 'plant'];
const DAILY: readonly PropName[] = ['plant', 'books', 'tulips', 'plant', 'books', 'laptop'];

/** The desk's three props for a moment: late at night books, a blanket and a candle; otherwise a daily prop, a mug and the weekday's prop. */
export function deskProps(phase: Phase, date: Date): [PropName, PropName, PropName] {
  if (phase === 'night' && (date.getHours() >= 23 || date.getHours() < 5)) return ['books', 'blanket', 'candle'];
  const weekday = WEEKDAY[date.getDay()] ?? 'plant';
  let daily = DAILY[(date.getDate() * 7) % DAILY.length] ?? 'plant';
  if (daily === weekday) daily = weekday === 'books' ? 'plant' : 'books';
  return [daily, 'mug', weekday];
}
