/**
 * @file moments.ts
 * @description Three small moments as clay objects: a parcel on the step for What's new (an update arrived; its string is the one coral), three keycaps for the keyboard shortcuts (one pressed now and then), and a cup on its side with a small spill for "Something went wrong" (its coral rim the one warm note).
 *
 * Used by: Pictures (Home's What's new card, the keyboard settings page, the error screen).
 */
import { Clay, type ClayPalette } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';

export type Moment = 'parcel' | 'keys' | 'cup';

const MOMENTS: Record<Moment, (K: Clay, t: number) => void> = {
  parcel(K, t) {
    const { g: G, coral } = K.pal;
    // The parcel breathes up a little, as if just set down.
    const s = t ? Math.max(0, Math.sin(t / 1400)) * 0.04 : 0;
    K.shadow(0, 0, 0, 1.0, 0.18);
    K.box(-0.7, -0.5, 0, 1.4, 1.0, 0.16, G[4]);
    K.box(-0.5, -0.38, 0.16 + s, 1.0, 0.76, 0.62, G[2]);
    K.line([0, -0.38, 0.78 + s], [0, 0.38, 0.78 + s], coral, 1.6)
      .line([-0.5, 0, 0.78 + s], [0.5, 0, 0.78 + s], coral, 1.6)
      .line([0, 0.38, 0.78 + s], [0, 0.38, 0.16 + s], coral, 1.6)
      .line([0.5, 0, 0.78 + s], [0.5, 0, 0.16 + s], coral, 1.6);
    const [bx, by] = K.p(0, 0, 0.8 + s);
    const c = K.c;
    const r = 0.11 * K.s;
    c.fillStyle = coral;
    c.beginPath();
    c.ellipse(bx - r, by - r * 0.3, r, r * 0.55, -0.4, 0, Math.PI * 2);
    c.ellipse(bx + r, by - r * 0.3, r, r * 0.55, 0.4, 0, Math.PI * 2);
    c.fill();
    K.box(0.12, -0.38, 0.5 + s, 0.3, 0.02, 0.2, G[0]);
  },
  keys(K, t) {
    const G = K.pal.g;
    const press = t ? Math.floor(t / 900) % 5 : -1;
    K.shadow(0, 0, 0, 1.4, 0.16);
    K.box(-1.15, -0.55, 0, 2.3, 1.1, 0.12, G[4]);
    (
      [
        ['⌘', -0.72],
        ['K', 0],
        ['?', 0.72],
      ] as const
    ).forEach(([ch, x], i) => {
      const dz = press === i ? -0.05 : 0;
      K.box(x - 0.3, -0.3, 0.12 + dz, 0.6, 0.6, 0.22, G[1]);
      const [lx, ly] = K.p(x, 0, 0.35 + dz);
      K.c.fillStyle = G[6];
      K.c.font = `600 ${Math.max(8, 0.32 * K.s)}px Geist, sans-serif`;
      K.c.textAlign = 'center';
      K.c.fillText(ch, lx, ly + 0.08 * K.s);
    });
    K.c.textAlign = 'start';
  },
  cup(K) {
    const { g: G, coral } = K.pal;
    const c = K.c;
    const u = K.s;
    const [x, y] = K.p(0, 0, 0);
    K.shadow(0, 0, 0, 1.2, 0.16);
    // The spill first, spreading from the cup's mouth, then the cup lying on its side over it.
    c.fillStyle = mix(G[3], G[2], 0.4);
    c.beginPath();
    c.ellipse(x + 0.62 * u, y + 0.02 * u, 0.55 * u, 0.16 * u, 0.05, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.arc(x + 1.25 * u, y + 0.08 * u, 0.05 * u, 0, Math.PI * 2);
    c.fill();
    const by = y - 0.3 * u;
    const L = 0.85 * u;
    const R = 0.3 * u;
    const g = c.createLinearGradient(0, by - R, 0, by + R);
    g.addColorStop(0, G[0]);
    g.addColorStop(0.55, G[1]);
    g.addColorStop(1, G[3]);
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(x - L / 2, by - R * 0.9);
    c.lineTo(x + L / 2, by - R);
    c.lineTo(x + L / 2, by + R);
    c.lineTo(x - L / 2, by + R * 0.9);
    c.ellipse(x - L / 2, by, R * 0.32, R * 0.9, 0, Math.PI / 2, Math.PI * 1.5);
    c.closePath();
    c.fill();
    c.beginPath();
    c.ellipse(x + L / 2, by, R * 0.36, R, 0, 0, Math.PI * 2);
    c.fillStyle = G[5];
    c.fill();
    c.strokeStyle = coral;
    c.lineWidth = Math.max(1.4, 0.05 * u);
    c.stroke();
    c.beginPath();
    c.ellipse(x - 0.02 * u, by - R - 0.1 * u, 0.2 * u, 0.13 * u, 0, Math.PI, Math.PI * 2);
    c.strokeStyle = G[2];
    c.lineWidth = Math.max(2, 0.08 * u);
    c.stroke();
  },
};

/** Draws a moment's object to fill w x h, standing on the lower part of the box. */
export function drawMoment(ctx: CanvasRenderingContext2D, w: number, h: number, pal: ClayPalette, moment: Moment, t: number): void {
  const s = Math.min(w / 3.4, h / 2.4);
  MOMENTS[moment](new Clay(ctx, w / 2, h * 0.72, s, pal), t);
}
