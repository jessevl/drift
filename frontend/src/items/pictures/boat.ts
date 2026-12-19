/**
 * @file boat.ts
 * @description The Drifter: a small clay boat whose sail, cargo and mooring say what sync is doing. Furled and still when everything is saved, under sail while changes go up, a crate aboard while changes wait, tied to a post when offline, two copies of a page aboard on a sync problem, and a lantern on the mast at night.
 *
 * Used by: Pictures (the sync boat beside "Synced"), and the Today desk's scenes later.
 */
import { Clay, material, type ClayPalette, type Phase } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';
import { flame } from '@frameer/clay/draw';

export type BoatState = 'idle' | 'sail' | 'crate' | 'moored' | 'conflict' | 'lantern' | 'done';

/** The sync line's state, as `computeSyncDisplayState` gives it. */
export type SyncState = 'synced' | 'syncing' | 'pending' | 'offline' | 'error';

/** What the boat does for a sync state at a time of day: a lit lantern replaces the furled sail at night. */
export function boatFor(sync: SyncState, phase: Phase): BoatState {
  switch (sync) {
    case 'syncing':
      return 'sail';
    case 'pending':
      return 'crate';
    case 'offline':
      return 'moored';
    case 'error':
      return 'conflict';
    case 'synced':
      return phase === 'night' ? 'lantern' : 'idle';
  }
}

const ell = (c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, fill: string) => {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
};

/**
 * The boat side on, a little from above, bow to the left. (x, y) is the middle of the waterline; k is pixels to a unit
 * (the hull is about 2.3 units long). `t` is 0 for a still frame.
 */
export function drawBoat(c: CanvasRenderingContext2D, x: number, y: number, k: number, st: BoatState, t: number, pal: ClayPalette): void {
  const G = pal.g;
  const dark = pal.dark;
  const moving = t > 0;
  const X = (u: number) => x + u * k;
  const Y = (v: number) => y + v * k;
  // Small, as in the header, the light hull would vanish on the bar: it is drawn a few steps darker.
  const small = k < 16;
  const hull = material(dark ? G[small ? 1 : 3] : G[small ? 4 : 1], pal);
  const inner = material(G[small ? 5 : 4], pal);
  const wood = material(G[small ? 6 : 5], pal);
  const under = st === 'sail' || st === 'crate';
  // Water: a soft disc behind and a ring that slowly widens.
  const r = moving ? (t / 3400) % 1 : 0.4;
  c.save();
  c.globalAlpha = 0.5 * (1 - r);
  c.strokeStyle = G[4];
  c.lineWidth = 1;
  c.beginPath();
  c.ellipse(X(0), Y(0.05), (1.45 + r * 0.5) * k, (0.26 + r * 0.09) * k, 0, 0, Math.PI * 2);
  c.stroke();
  c.restore();
  c.save();
  c.globalAlpha = dark ? 0.5 : 0.65;
  ell(c, X(0), Y(0.05), 1.45 * k, 0.26 * k, G[small ? 3 : 2]);
  c.restore();
  if (st === 'moored') {
    ell(c, X(1.42), Y(0.06), 0.12 * k, 0.04 * k, G[4]);
    c.fillStyle = wood.l;
    c.fillRect(X(1.36), Y(-0.62), 0.12 * k, 0.68 * k);
    ell(c, X(1.42), Y(-0.62), 0.06 * k, 0.025 * k, wood.t);
  }
  c.save();
  const bob = moving ? Math.sin(t / 1000) * 0.03 * k : 0;
  c.translate(0, bob);
  const lean = (moving ? Math.sin(t / 1500) * 0.025 : 0) + (st === 'conflict' ? 0.07 : 0) + (under ? -0.03 : 0);
  c.translate(x, y);
  c.rotate(lean);
  c.translate(-x, -y);
  const hullPath = () => {
    c.beginPath();
    c.moveTo(X(-1.15), Y(-0.46));
    c.quadraticCurveTo(X(-0.1), Y(-0.2), X(0.98), Y(-0.3));
    c.lineTo(X(0.9), Y(0.04));
    c.bezierCurveTo(X(0.3), Y(0.34), X(-0.75), Y(0.26), X(-1.15), Y(-0.46));
    c.closePath();
  };
  // The inside over the far gunwale, a thwart, then the near side of the hull.
  c.beginPath();
  c.moveTo(X(-1.15), Y(-0.46));
  c.quadraticCurveTo(X(-0.1), Y(-0.62), X(0.98), Y(-0.3));
  c.quadraticCurveTo(X(-0.1), Y(-0.2), X(-1.15), Y(-0.46));
  c.closePath();
  c.fillStyle = inner.r;
  c.fill();
  c.save();
  c.clip();
  ell(c, X(-0.05), Y(-0.3), 0.75 * k, 0.07 * k, inner.l);
  c.restore();
  c.fillStyle = wood.t;
  c.beginPath();
  c.moveTo(X(0.08), Y(-0.45));
  c.lineTo(X(0.36), Y(-0.43));
  c.lineTo(X(0.32), Y(-0.27));
  c.lineTo(X(0.04), Y(-0.29));
  c.closePath();
  c.fill();
  const hg = c.createLinearGradient(0, Y(-0.35), 0, Y(0.2));
  hg.addColorStop(0, hull.t);
  hg.addColorStop(0.45, hull.l);
  hg.addColorStop(1, hull.r);
  hullPath();
  c.fillStyle = hg;
  c.fill();
  c.save();
  hullPath();
  c.clip();
  c.fillStyle = mix(hull.r, G[6], 0.45);
  c.fillRect(X(-1.3), Y(-0.02), 2.4 * k, 0.4 * k);
  c.restore();
  c.strokeStyle = mix(hull.t, '#FFFFFF', dark ? 0.1 : 0.6);
  c.lineWidth = Math.max(0.8, 0.022 * k);
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(X(-1.12), Y(-0.455));
  c.quadraticCurveTo(X(-0.1), Y(-0.21), X(0.96), Y(-0.3));
  c.stroke();
  // Cargo before the mast, so the sail falls in front of it.
  if (st === 'crate') {
    const K = new Clay(c, X(0.52), Y(-0.36), 0.2 * k, pal);
    K.box(-0.5, -0.5, 0, 1, 1, 0.85, G[3]);
    K.line([0, -0.5, 0.85], [0, 0.5, 0.85], pal.coral, 1.2).line([-0.5, 0, 0.85], [0.5, 0, 0.85], pal.coral, 1.2);
  }
  if (st === 'conflict') {
    c.save();
    c.translate(X(0.5), Y(-0.38));
    c.rotate(-0.3);
    c.fillStyle = G[1];
    c.strokeStyle = G[4];
    c.lineWidth = 0.8;
    c.fillRect(-0.1 * k, -0.2 * k, 0.2 * k, 0.26 * k);
    c.strokeRect(-0.1 * k, -0.2 * k, 0.2 * k, 0.26 * k);
    c.rotate(0.45);
    c.fillStyle = G[0];
    c.fillRect(-0.04 * k, -0.2 * k, 0.2 * k, 0.26 * k);
    c.strokeRect(-0.04 * k, -0.2 * k, 0.2 * k, 0.26 * k);
    c.restore();
  }
  // Mast, boom and sail: furled along the boom at rest, filled under way.
  const mx = -0.12;
  const top = -1.5;
  const foot = -0.44;
  c.strokeStyle = wood.l;
  c.lineWidth = Math.max(1.2, 0.045 * k);
  c.beginPath();
  c.moveTo(X(mx), Y(-0.3));
  c.lineTo(X(mx), Y(top));
  c.stroke();
  c.lineWidth = Math.max(1, 0.035 * k);
  c.beginPath();
  c.moveTo(X(mx), Y(foot));
  c.lineTo(X(0.78), Y(foot - 0.04));
  c.stroke();
  if (st === 'sail' || st === 'crate' || st === 'done') {
    const fill = st === 'sail' && moving ? 0.22 + Math.sin(t / 700) * 0.04 : 0.18;
    const sg = c.createLinearGradient(X(mx), 0, X(0.8), 0);
    sg.addColorStop(0, dark ? G[2] : G[0]);
    sg.addColorStop(1, dark ? G[3] : G[2]);
    c.beginPath();
    c.moveTo(X(mx + 0.03), Y(top + 0.05));
    c.quadraticCurveTo(X(0.55 + fill), Y(-0.85), X(0.76), Y(foot - 0.08));
    c.lineTo(X(mx + 0.03), Y(foot - 0.05));
    c.closePath();
    c.fillStyle = sg;
    c.fill();
    c.strokeStyle = G[4];
    c.lineWidth = 0.8;
    c.stroke();
  } else {
    c.strokeStyle = dark ? G[2] : G[small ? 3 : 1];
    c.lineWidth = Math.max(2, 0.1 * k);
    c.beginPath();
    c.moveTo(X(mx + 0.05), Y(foot - 0.05));
    c.lineTo(X(0.7), Y(foot - 0.09));
    c.stroke();
  }
  // The pennant, the boat's only coral: it streams under way, hangs when moored, stands up when done.
  const pf = st === 'moored' ? 0.35 : st === 'done' ? 1.15 : under ? 1 : 0.7;
  const wav = moving ? Math.sin(t / 260) * 0.05 : 0;
  c.beginPath();
  c.moveTo(X(mx), Y(top));
  c.lineTo(X(mx), Y(top + 0.16));
  c.quadraticCurveTo(X(mx + 0.18 * pf), Y(top + 0.1 + wav + (1 - pf) * 0.18), X(mx + 0.34 * pf), Y(top + 0.1 + (1 - pf) * 0.3 + wav));
  c.closePath();
  c.fillStyle = pal.coral;
  c.fill();
  if (st === 'lantern') {
    const lx = X(mx + 0.13);
    const ly = Y(-1.0);
    const K = new Clay(c, lx, ly + 0.1 * k, 0.17 * k, pal);
    K.glow(0, 0, 0.6, (k > 40 ? 1.8 : 0.9) * k, pal.warm, 0.32);
    c.strokeStyle = G[6];
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(X(mx), Y(-1.1));
    c.lineTo(lx, Y(-1.1));
    c.lineTo(lx, ly - 0.07 * k);
    c.stroke();
    K.cyl(0, 0, 0, 0.42, 0.95, G[6], { topFill: G[7] });
    const [fx, fy] = K.p(0, 0, 0.3);
    flame(c, fx, fy, 0.12 * k, t, pal);
  }
  c.restore();
  if (st === 'moored') {
    c.strokeStyle = wood.r;
    c.lineWidth = Math.max(0.8, 0.02 * k);
    c.beginPath();
    c.moveTo(X(0.9), Y(-0.2) + bob);
    c.quadraticCurveTo(X(1.15), Y(-0.1), X(1.38), Y(-0.48));
    c.stroke();
  }
  // A veil of water over the keel.
  c.save();
  c.beginPath();
  c.rect(X(-1.7), Y(0.05), 3.4 * k, 0.4 * k);
  c.clip();
  c.globalAlpha = dark ? 0.75 : 0.8;
  ell(c, X(0), Y(0.05), 1.45 * k, 0.26 * k, G[2]);
  c.restore();
  if (under && moving) {
    c.strokeStyle = G[4];
    c.lineWidth = 1;
    c.globalAlpha = 0.7;
    for (let i = 0; i < 3; i++) {
      const f = (t / 700 + i / 3) % 1;
      c.beginPath();
      c.arc(X(1.05 + f * 0.45), Y(0.02), (0.08 + f * 0.12) * k, -0.9, 0.9);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
}

/** The paper boat: a folded boat seen from the side, a little from above, bobbing on t (0 for still). (x, y) is the middle of its waterline; s is pixels to a unit (it is about 3.2 units long). */
export function drawPaperBoat(c: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, pal: ClayPalette, seed = 0): void {
  const G = pal.g;
  const R2 = Math.SQRT1_2;
  const B = (u: number, v: number, z: number): [number, number, number] => [(u + v) * R2, (v - u) * R2, z];
  const pts = (list: readonly (readonly [number, number, number])[]) => list.map(([u, v, z]) => B(u, v, z));
  const K = new Clay(c, x, y, s, pal);
  c.save();
  K.shadow(0, 0, 0, 1.5, 0.1);
  if (t) {
    c.translate(0, Math.sin(t / 900 + seed) * s * 0.05);
    c.translate(x, y);
    c.rotate(Math.sin(t / 1300 + seed) * 0.03);
    c.translate(-x, -y);
  }
  const wall = (side: number, fill: string | CanvasGradient) =>
    K.poly(pts([[-1.6, 0, 0.98], [-1.0, 0.5 * side, 0.75], [1.0, 0.5 * side, 0.75], [1.6, 0, 0.98], [0.8, 0.12 * side, 0], [-0.8, 0.12 * side, 0]]), fill, G[4]);
  wall(-1, mix(G[3], G[2], 0.4));
  K.poly(pts([[-0.9, 0, 0.78], [0.1, 0, 0.78], [0.1, 0, 1.9]]), G[0], G[3]);
  K.poly(pts([[0.1, 0, 0.78], [1.05, 0, 0.78], [0.1, 0, 1.9]]), G[2], G[3]);
  wall(1, K.grad(B(0, 0.5, 0.75), B(0, 0.12, 0), G[1], G[2]));
  c.restore();
}
