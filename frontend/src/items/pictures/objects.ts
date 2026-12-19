/**
 * @file objects.ts
 * @description Ten small clay objects: a lantern held up when a search finds nothing, and the settings pages' objects: the lamp for Appearance, keys for Account, an hourglass for the Focus timer, two chairs at a table for Members, a bookshelf for Storage, a padlock for Security, moving boxes for Import, a plug at its socket for Integrations, and the lighthouse. Grey with one coral detail; the lantern's flame flickers, a grain falls through the hourglass, and in the evening and at night the lamp is on and the lighthouse turns its beam.
 *
 * Used by: empties (the lantern of an empty search). The other objects headed the settings pages until they moved to plain icon tiles; they stay drawn for a later use.
 */
import { Clay, hash, material, type ClayPalette, type Phase } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';
import { dot, flame } from '@frameer/clay/draw';

export type ObjectName = 'lantern' | 'lighthouse' | 'bookshelf' | 'keys' | 'boxes' | 'lamp' | 'chairs' | 'hourglass' | 'padlock' | 'plug';

// The lamp and the lighthouse are lit only once the day is over, like the desk's lamp.
const isLit = (phase: Phase) => phase === 'evening' || phase === 'night';

const OBJECTS: Record<ObjectName, (K: Clay, t: number, phase: Phase) => void> = {
  lantern(K, t) {
    const { g: G, warm } = K.pal;
    const c = K.c;
    const s = K.s;
    // A pool of warm light on the ground under it.
    const [gx, gy, rx, ry] = K.ell(0, 0, 0, 1.3);
    c.save();
    c.translate(gx, gy);
    c.scale(1, ry / rx);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, `rgba(${warm},0.28)`);
    g.addColorStop(1, `rgba(${warm},0)`);
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, rx, 0, Math.PI * 2);
    c.fill();
    c.restore();
    K.cyl(0, 0, 0, 0.3, 0.1, G[6]);
    // The glass: pale and lit from within, so its faces are lighter than a plain grey material.
    K.cyl(0, 0, 0.1, 0.24, 0.6, { t: G[2], l: mix(G[1], G[3], 0.4), r: G[4], e: G[0] }, { topFill: G[6] });
    const [fx, fy] = K.p(0, 0, 0.22);
    flame(c, fx, fy, 0.3 * s, t, K.pal);
    K.glow(0, 0, 0.45, 1.4 * s, warm, 0.3);
    K.cyl(0, 0, 0.7, 0.27, 0.08, G[6]);
    const [hx, hy] = K.p(0, 0, 0.9);
    c.beginPath();
    c.arc(hx, hy, 0.16 * s, Math.PI, 0);
    c.strokeStyle = G[6];
    c.lineWidth = Math.max(1.5, 0.05 * s);
    c.stroke();
  },
  lighthouse(K, t, phase) {
    const { g: G, coral, coralLight, dark } = K.pal;
    const c = K.c;
    const s = K.s;
    const lit = isLit(phase);
    K.shadow(0, 0, 0, 1.0, 0.18);
    K.sphere(0.25, 0.3, 0.05, 0.35, G[5]);
    K.sphere(-0.3, 0.2, 0.0, 0.4, G[4]);
    for (let i = 0; i < 4; i++) K.cyl(0, 0, 0.2 + i * 0.42, 0.34 - i * 0.04, 0.42, i % 2 ? G[4] : G[1]);
    K.disc(0, 0, 1.88, 0.28, G[6]);
    const lamp = { t: mix(coralLight, '#FFFFFF', 0.6), l: coralLight, r: coral, e: mix(coralLight, '#FFFFFF', 0.9) };
    K.cyl(0, 0, 1.88, 0.16, 0.26, lit ? lamp : G[2]);
    K.sphere(0, 0, 2.2, 0.17, G[6]);
    if (lit) {
      // The beam sweeps round once every 8 s; a still frame shows it at full length.
      const [lx, ly] = K.p(0, 0, 2.0);
      const len = Math.cos((t / 8000) * Math.PI * 2) * 2.6 * s;
      c.save();
      // Light adds on a dark page and tints on a light one, so the beam reads in both themes.
      c.globalCompositeOperation = dark ? 'screen' : 'multiply';
      c.globalAlpha = dark ? 0.16 : 0.12;
      c.beginPath();
      c.moveTo(lx, ly);
      c.lineTo(lx + len, ly - 0.35 * s);
      c.lineTo(lx + len, ly + 0.25 * s);
      c.closePath();
      c.fillStyle = dark ? mix(coralLight, '#FFFFFF', 0.5) : coral;
      c.fill();
      c.restore();
    }
  },
  bookshelf(K) {
    const { g: G, coral } = K.pal;
    const spines = [G[1], G[3], G[2], G[5]];
    K.shadow(0, 0.2, 0, 1.0, 0.16);
    K.box(-0.6, -0.25, 0, 1.2, 0.5, 1.5, G[4]);
    for (const z0 of [0.12, 0.8]) {
      K.poly([[-0.5, 0.25, z0], [0.5, 0.25, z0], [0.5, 0.25, z0 + 0.58], [-0.5, 0.25, z0 + 0.58]], G[7]);
      // Hashed widths and heights: the books differ but stay put from frame to frame.
      let u = -0.46;
      for (let i = 0; u < 0.42; i++) {
        const w = 0.07 + hash(i + z0 * 10) * 0.05;
        const h = 0.38 + hash(i * 3 + z0) * 0.16;
        const fill = i === 3 && z0 < 0.5 ? coral : (spines[i % 4] ?? G[2]);
        K.poly([[u, 0.25, z0], [u + w, 0.25, z0], [u + w, 0.25, z0 + h], [u, 0.25, z0 + h]], fill);
        u += w + 0.015;
      }
    }
  },
  keys(K) {
    const { g: G, coral, dark } = K.pal;
    const s = K.s;
    K.shadow(0, 0, 0, 1.0, 0.12);
    K.ring(0, 0, 0.03, 0.28, G[5], Math.max(2, 0.07 * s));
    // The bow's hole shows the page through it: the lightest grey by day, a deep one in the dark theme.
    const hole = dark ? G[7] : G[0];
    const key = (ang: number, col: string) => {
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      const [ex, ey, bx, by] = [cos, sin, cos * 0.45, sin * 0.45];
      K.disc(bx, by, 0.03, 0.2, col);
      K.disc(bx, by, 0.035, 0.07, hole);
      K.line([bx, by, 0.04], [ex, ey, 0.04], col, Math.max(2.5, 0.09 * s));
      const [tx, ty] = [ex - cos * 0.15, ey - sin * 0.15];
      K.line([tx, ty, 0.04], [tx + 0.08, ty + 0.08, 0.04], col, 2);
    };
    key(0.5, G[4]);
    key(1.9, G[5]);
    // The fob.
    K.poly([[0.0, -0.35, 0.02], [0.32, -0.62, 0.02], [0.48, -0.45, 0.02], [0.16, -0.18, 0.02]], coral);
  },
  boxes(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.3, 0.16);
    K.box(-0.65, -0.5, 0, 1.15, 1.0, 0.75, G[3]);
    K.line([-0.1, -0.5, 0.75], [-0.1, 0.5, 0.75], G[2], 3);
    K.box(-0.45, -0.35, 0.75, 0.8, 0.7, 0.55, G[3]);
    // The tape over the top box, running down its front.
    K.line([-0.05, -0.35, 1.3], [-0.05, 0.35, 1.3], coral, 3).line([-0.05, 0.35, 1.3], [-0.05, 0.35, 1.02], coral, 3);
    // The label on the bottom box.
    K.poly([[-0.4, 0.5, 0.25], [-0.05, 0.5, 0.25], [-0.05, 0.5, 0.45], [-0.4, 0.5, 0.45]], G[1]);
  },
  lamp(K, _t, phase) {
    const { g: G, coralLight, warm } = K.pal;
    const c = K.c;
    const s = K.s;
    const on = isLit(phase);
    K.shadow(0, 0, 0, 0.8, 0.16);
    K.disc(0, 0, 0, 0.35, material(G[6], K.pal).l);
    K.line([0, 0, 0], [0, 0, 1.4], G[6], 2.5);
    if (on) K.glow(0, 0, 1.0, 1.6 * s, warm, 0.3);
    const [lx, ly] = K.p(0, 0, 1.25);
    const r = 0.45 * s;
    c.beginPath();
    c.moveTo(lx - r, ly);
    c.lineTo(lx - r * 0.5, ly - 0.55 * s);
    c.lineTo(lx + r * 0.5, ly - 0.55 * s);
    c.lineTo(lx + r, ly);
    c.closePath();
    c.fillStyle = material(G[3], K.pal).l;
    c.fill();
    // The shade's open bottom: lit coral when on, a grey hollow when off.
    c.beginPath();
    c.ellipse(lx, ly, r, r * 0.33, 0, 0, Math.PI * 2);
    c.fillStyle = on ? coralLight : G[5];
    c.fill();
  },
  // Lighthouse's two chairs at a small table (its chairs object), for Members: people in one place, one cup in coral.
  chairs(K) {
    const { g: G, coralLight } = K.pal;
    K.shadow(0, 0, 0, 1.6, 0.14);
    const chair = (x: number, y: number, back: 'x' | 'y') => {
      K.box(x - 0.3, y - 0.3, 0.4, 0.6, 0.6, 0.1, G[4]);
      for (const [a, b] of [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]] as const) K.line([x + a, y + b, 0], [x + a, y + b, 0.4], G[6], 1.5);
      if (back === 'x') K.box(x - 0.3, y - 0.3, 0.5, 0.08, 0.6, 0.6, G[4]);
      else K.box(x - 0.3, y - 0.3, 0.5, 0.6, 0.08, 0.6, G[4]);
    };
    chair(-0.9, 0, 'x');
    chair(0, -0.9, 'y');
    K.cyl(0.15, 0.2, 0, 0.05, 0.5, G[6]);
    K.cyl(0.15, 0.2, 0.5, 0.42, 0.05, G[3]);
    K.cyl(0.0, 0.1, 0.55, 0.09, 0.14, G[1], { topFill: G[6] });
    K.cyl(0.32, 0.3, 0.55, 0.09, 0.14, material(coralLight, K.pal), { topFill: G[6] });
  },
  // An hourglass for the Focus timer: grey sand in pale glass between two caps; the thin stream running is the coral.
  hourglass(K, t) {
    const { g: G, coral } = K.pal;
    const c = K.c;
    const posts: ReadonlyArray<readonly [number, number]> = [[-0.24, -0.24], [0.24, -0.24], [-0.24, 0.24], [0.24, 0.24]];
    const post = ([x, y]: readonly [number, number]) => K.line([x, y, 0.08], [x, y, 1.24], G[6], Math.max(1.2, 0.05 * K.s));
    // Two bulbs with a pinch between them, so it reads as an hourglass and not a lantern.
    const bulbs = [0.37, 0.95] as const;
    K.shadow(0, 0, 0, 0.7, 0.16);
    K.cyl(0, 0, 0, 0.38, 0.08, G[6]);
    // The posts behind the glass first, the front one after it.
    posts.filter(([x, y]) => x + y < 0.4).forEach(post);
    K.cyl(0, 0, 0.08, 0.2, 0.1, G[3]);
    K.sphere(0, 0, 0.2, 0.13, G[3]);
    K.sphere(0, 0, 0.9, 0.16, G[3]);
    K.line([0, 0, 0.82], [0, 0, 0.28], coral, Math.max(1, 0.035 * K.s));
    // A grain on its way down, once a second; a still frame shows it halfway.
    const fall = t ? (t % 1000) / 1000 : 0.5;
    const [gx, gy] = K.p(0, 0, 0.78 - fall * 0.45);
    dot(c, gx, gy, Math.max(1, 0.03 * K.s), coral);
    // The glass over the sand: pale and see-through, each bulb with a faint rim.
    c.globalAlpha = 0.35;
    for (const z of bulbs) K.sphere(0, 0, z, 0.27, G[0]);
    c.globalAlpha = 1;
    for (const z of bulbs) {
      const [bx, by] = K.p(0, 0, z);
      c.beginPath();
      c.arc(bx, by, 0.27 * K.s, 0, Math.PI * 2);
      c.strokeStyle = G[5];
      c.lineWidth = 1;
      c.globalAlpha = 0.6;
      c.stroke();
      c.globalAlpha = 1;
    }
    K.cyl(0, 0, 1.24, 0.38, 0.08, G[6]);
    posts.filter(([x, y]) => x + y >= 0.4).forEach(post);
  },
  // A padlock for Security: a grey body under a dark shackle, the keyhole in coral.
  padlock(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 0.85, 0.16);
    // The shackle: a U in the x-z plane, drawn first so the body hides where its legs go in.
    const arc: Array<[number, number, number]> = [[-0.27, 0, 0.6]];
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI - (i / 12) * Math.PI;
      arc.push([Math.cos(a) * 0.27, 0, 1.0 + Math.sin(a) * 0.27]);
    }
    arc.push([0.27, 0, 0.6]);
    for (let i = 1; i < arc.length; i++) {
      const [a, b] = [arc[i - 1], arc[i]];
      if (a && b) K.line(a, b, G[6], Math.max(3, 0.12 * K.s));
    }
    K.box(-0.45, -0.15, 0, 0.9, 0.3, 0.72, G[4]);
    // The keyhole on the front face (y = 0.15): a round top and a slot under it.
    const hole: Array<[number, number, number]> = [];
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      hole.push([Math.cos(a) * 0.07, 0.151, 0.44 + Math.sin(a) * 0.07]);
    }
    K.poly(hole, coral);
    K.poly([[-0.03, 0.151, 0.44], [0.03, 0.151, 0.44], [0.045, 0.151, 0.24], [-0.045, 0.151, 0.24]], coral);
  },
  // A plug about to go into its socket, for Integrations: two things that connect; the socket's light is the coral.
  plug(K) {
    const { g: G, coral } = K.pal;
    K.shadow(-0.1, -0.05, 0, 1.1, 0.14);
    K.box(-0.95, -0.3, 0, 0.5, 0.6, 0.48, G[4]);
    // The two holes on the socket's face toward the plug, and its light on top.
    for (const y of [-0.12, 0.12]) K.poly([[-0.449, y - 0.04, 0.2], [-0.449, y + 0.04, 0.2], [-0.449, y + 0.04, 0.3], [-0.449, y - 0.04, 0.3]], G[7]);
    K.disc(-0.7, 0.1, 0.481, 0.07, coral);
    for (const y of [-0.12, 0.12]) K.line([0.0, y, 0.25], [-0.3, y, 0.25], G[6], Math.max(2, 0.07 * K.s));
    K.box(0.0, -0.22, 0.08, 0.42, 0.44, 0.34, G[3]);
    // The cable, from the back of the plug out along the floor.
    const cable: Array<[number, number, number]> = [[0.42, 0, 0.22], [0.62, -0.05, 0.12], [0.78, -0.15, 0.03], [0.95, -0.35, 0.02]];
    for (let i = 1; i < cable.length; i++) {
      const [a, b] = [cable[i - 1], cable[i]];
      if (a && b) K.line(a, b, G[6], Math.max(2, 0.08 * K.s));
    }
  },
};

/**
 * Draws an object to fill w x h, in the proportions it was designed in; `t` is the loop's clock in ms, 0 for a
 * still frame. `phase` lights the lamp and the lighthouse in the evening and at night.
 */
export function drawObject(ctx: CanvasRenderingContext2D, w: number, h: number, pal: ClayPalette, name: ObjectName, t: number, phase: Phase = 'day'): void {
  // The lantern was drawn in a 120 x 96 box, the settings objects in a 64 x 60 one; the keys lie flat, so they sit higher.
  if (name === 'lantern') {
    OBJECTS.lantern(new Clay(ctx, w / 2, (h * 76) / 96, Math.min(w / 120, h / 96) * 34, pal), t, phase);
    return;
  }
  // The chairs and the plug spread wide on the floor, so they sit a little higher and smaller.
  const oy = name === 'keys' ? 36 : name === 'chairs' ? 46 : name === 'plug' ? 48 : 52;
  const scale = name === 'lighthouse' ? 18 : name === 'keys' || name === 'chairs' || name === 'plug' ? 22 : 24;
  OBJECTS[name](new Clay(ctx, w / 2, (h * oy) / 60, Math.min(w / 64, h / 60) * scale, pal), t, phase);
}
