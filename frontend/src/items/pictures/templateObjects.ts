/**
 * @file templateObjects.ts
 * @description The template cards' pictures: each template of Pages, Whiteboards and Bases as one small clay object, grey with one coral detail. Pages are stationery (a sheet and pencil, a clipboard, a plan pinned flat, a week of dots, a book with notes, a journal), Whiteboards are what the board holds (the easel, swatches, blocks round a decision, notes in columns, a mind map, jars of notes), Bases are where records live (a card drawer, a coin jar, a card file, a specimen drawer, a marked stack, a desk calendar).
 *
 * Each object is fitted to its card by its own outline (`fit.ts`), so tall and flat ones both fill it.
 *
 * Used by: Pictures (the template cards of Pages, Whiteboards and Bases).
 */
import { Clay, hash, material, type ClayPalette, type Material, type Point3 } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';
import { dot } from '@frameer/clay/draw';
import { fitTo, outlineOf, type Outline } from '@frameer/clay/fit';

export type BaseTemplateObject = 'blank' | 'budget' | 'crm' | 'catalog' | 'reading' | 'content';
export type PageTemplateObject = 'blank' | 'meeting' | 'plan' | 'weekly' | 'reading' | 'journal';
export type BoardTemplateObject = 'blank' | 'mood' | 'flow' | 'kanban' | 'mind' | 'retro';

type Draw = (K: Clay, t: number) => void;
type Quad = [Point3, Point3, Point3, Point3];

// Clear glass in the clay greys, for the coin jar and the retro jars.
const glass = (K: Clay): Material => {
  const G = K.pal.g;
  return { t: G[1], l: mix(G[1], G[2], 0.5), r: G[3], e: G[0] };
};

// A card standing in the plane y = y0, facing the viewer's left.
function card(K: Clay, x: number, y0: number, z: number, w: number, h: number, fill: string, edge?: string): void {
  K.poly([[x, y0, z], [x + w, y0, z], [x + w, y0, z + h], [x, y0, z + h]], fill, edge);
}

// A sheet lying flat at height z, half-size w by d, turned by a radians: paper is never quite square to the desk.
function rect(cx: number, cy: number, z: number, w: number, d: number, a: number): Quad {
  const at = (u: number, v: number): Point3 => [cx + u * Math.cos(a) - v * Math.sin(a), cy + u * Math.sin(a) + v * Math.cos(a), z];
  return [at(-w, -d), at(w, -d), at(w, d), at(-w, d)];
}

// n ruled lines down a sheet; `short` leaves the last one unfinished, as writing would.
function lines(K: Clay, x0: number, x1: number, y0: number, n: number, z: number, gap: number, col: string, short = false): void {
  for (let i = 0; i < n; i++) K.line([x0, y0 + i * gap, z], [x1 - (i === n - 1 && short ? (x1 - x0) * 0.4 : 0), y0 + i * gap, z], col, 1);
}

const BASES: Record<BaseTemplateObject, Draw> = {
  // A card drawer pulled out, one blank card: a base with nothing in it yet.
  blank(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.3, 0.16);
    K.box(-0.7, -0.9, 0, 1.4, 0.9, 1.3, G[4]);
    K.box(-0.6, 0, 0.62, 1.2, 0.9, 0.5, G[3]);
    K.poly([[-0.52, 0.06, 1.12], [0.52, 0.06, 1.12], [0.52, 0.84, 1.12], [-0.52, 0.84, 1.12]], G[6]);
    card(K, -0.45, 0.12, 0.7, 0.9, 0.45, G[1], G[3]);
    K.line([-0.12, 0.9, 0.95], [0.12, 0.9, 0.95], G[6], 2.5);
    K.poly([[-0.15, 0.9, 0.78], [0.15, 0.9, 0.78], [0.15, 0.9, 0.86], [-0.15, 0.9, 0.86]], coral);
  },
  budget(K) {
    const { g: G, coral, coralLight } = K.pal;
    K.shadow(0, 0, 0, 0.9, 0.18);
    for (let i = 0; i < 5; i++) K.cyl(0, 0, 0.05 + i * 0.08, 0.3, 0.07, material(i === 4 ? coralLight : G[3], K.pal));
    K.c.globalAlpha = 0.38;
    K.cyl(0, 0, 0, 0.42, 1.0, glass(K), { open: true });
    K.c.globalAlpha = 1;
    K.ring(0, 0, 1.0, 0.42, G[3], 1.5);
    K.cyl(0, 0, 1.0, 0.44, 0.12, G[5]);
    K.poly([[-0.2, 0.42, 0.35], [0.25, 0.32, 0.35], [0.25, 0.32, 0.6], [-0.2, 0.42, 0.6]], coral);
  },
  catalog(K) {
    const { g: G, coral } = K.pal;
    const greys = [G[4], G[3], G[5]] as const;
    K.shadow(0, 0, 0, 1.4, 0.14);
    K.box(-1.0, -0.7, 0, 2.0, 1.4, 0.3, G[4]);
    K.poly([[-0.92, -0.62, 0.3], [0.92, -0.62, 0.3], [0.92, 0.62, 0.3], [-0.92, 0.62, 0.3]], G[6]);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 2; j++) {
        const x = -0.88 + i * 0.6;
        const y = -0.58 + j * 0.6;
        K.poly([[x, y, 0.3], [x + 0.54, y, 0.3], [x + 0.54, y + 0.54, 0.3], [x, y + 0.54, 0.3]], G[2]);
        const col = i === 1 && j === 1 ? coral : (greys[(i + j) % 3] ?? G[4]);
        K.sphere(x + 0.27, y + 0.27, 0.42, 0.13 + hash(i * 3 + j) * 0.04, material(col, K.pal));
      }
    }
  },
  crm(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.2, 0.16);
    K.box(-0.8, -0.45, 0, 1.6, 0.9, 0.35, G[5]);
    for (let i = 0; i < 6; i++) {
      const y = -0.35 + i * 0.13;
      const tab = -0.65 + (i % 3) * 0.4;
      card(K, -0.7, y, 0.3, 1.4, 0.45 + (i % 2) * 0.04, i % 2 ? G[0] : G[1], G[3]);
      card(K, tab, y, 0.75 + (i % 2) * 0.04, 0.3, 0.12, i === 3 ? coral : G[2]);
    }
  },
  reading(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.0, 0.16);
    const books = [[G[5], 0], [G[2], 0.06], [G[6], -0.05]] as const;
    books.forEach(([c, d], i) => K.box(-0.6 + d, -0.42 - d, i * 0.24, 1.2 - i * 0.12, 0.84, 0.24, c));
    K.poly([[0.45, 0.42, 0.55], [0.75, 0.42, 0.45], [0.75, 0.42, 0.2], [0.45, 0.42, 0.3]], coral);
    K.line([0.25, 0.42, 0.65], [0.45, 0.42, 0.48], G[5], 1);
  },
  // The content calendar is a desk calendar, today's square in coral.
  content(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0.1, 0, 1.2, 0.16);
    K.line([0.0, -0.45, 0], [0.0, -0.02, 1.2], G[6], 2);
    K.box(-0.9, 0, 0, 1.8, 0.1, 1.4, G[1]);
    K.poly([[-0.9, 0.11, 1.2], [0.9, 0.11, 1.2], [0.9, 0.11, 1.4], [-0.9, 0.11, 1.4]], G[4]);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 7; c++) {
        const x = -0.82 + c * 0.235;
        const z = 0.88 - r * 0.25;
        const filled = hash(r * 7 + c) > 0.62;
        card(K, x, 0.11, z, 0.19, 0.19, r === 2 && c === 3 ? coral : filled ? G[3] : G[2]);
      }
    }
  },
};

const PAGES: Record<PageTemplateObject, Draw> = {
  blank(K) {
    const G = K.pal.g;
    K.shadow(0, 0, 0, 1.2, 0.12);
    K.poly(rect(0, 0, 0.02, 0.6, 0.8, 0.12), G[0], G[3]);
    K.line([0.55, 0.75, 0.05], [1.1, 0.1, 0.05], G[6], 3).line([0.55, 0.75, 0.05], [0.47, 0.84, 0.05], G[4], 2);
  },
  meeting(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.3, 0.12);
    K.box(-0.62, -0.8, 0, 1.24, 1.6, 0.06, G[5]);
    K.box(-0.54, -0.66, 0.06, 1.08, 1.38, 0.02, G[0], { flat: true });
    K.box(-0.22, -0.88, 0.08, 0.44, 0.24, 0.1, G[6]);
    lines(K, -0.4, 0.4, -0.35, 5, 0.09, 0.22, G[3], true);
    K.line([-0.48, -0.35, 0.09], [-0.48, 0.53, 0.09], coral, 1.5);
  },
  plan(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.3, 0.12);
    K.poly(rect(0, 0, 0.02, 0.8, 0.62, -0.05), mix(G[1], G[2], 0.5), G[3]);
    for (let i = -3; i <= 3; i++) K.line([i * 0.2, -0.58, 0.03], [i * 0.2, 0.58, 0.03], G[3], 0.6);
    for (let j = -2; j <= 2; j++) K.line([-0.75, j * 0.22, 0.03], [0.75, j * 0.22, 0.03], G[3], 0.6);
    K.box(-0.4, -0.25, 0.03, 0.5, 0.3, 0.02, G[4], { flat: true });
    K.box(0.2, 0.05, 0.03, 0.35, 0.3, 0.02, G[4], { flat: true });
    K.box(-0.9, 0.7, 0.02, 1.4, 0.12, 0.04, G[2]);
    K.sphere(0.6, -0.45, 0.08, 0.07, material(coral, K.pal));
  },
  // A week of dots across the top, today's in coral.
  weekly(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.3, 0.12);
    K.box(-0.7, -0.75, 0, 1.4, 1.5, 0.14, G[4]);
    K.box(-0.64, -0.7, 0.14, 1.3, 1.4, 0.02, G[0], { flat: true });
    for (let i = 0; i < 6; i++) K.ring(-0.66, -0.55 + i * 0.22, 0.17, 0.05, G[6], 1.2);
    for (let i = 0; i < 7; i++) {
      const [x, y] = K.p(-0.35 + i * 0.15, -0.4, 0.17);
      dot(K.c, x, y, Math.max(1.4, 0.04 * K.s), i === 3 ? coral : G[3]);
    }
    lines(K, -0.4, 0.5, -0.05, 4, 0.17, 0.22, G[3], true);
  },
  reading(K) {
    const { g: G, coral, coralLight } = K.pal;
    K.shadow(0, 0, 0, 1.2, 0.14);
    K.box(-0.62, -0.45, 0, 1.24, 0.9, 0.3, G[5]);
    K.box(-0.58, -0.43, 0.03, 1.18, 0.86, 0.24, G[1], { flat: true });
    K.box(-0.62, -0.45, 0.3, 1.24, 0.9, 0.04, G[5]);
    K.poly(rect(0.1, -0.55, 0.22, 0.18, 0.14, 0.2), G[0], G[3]);
    K.poly(rect(-0.25, -0.52, 0.2, 0.15, 0.12, -0.15), mix(G[2], coralLight, 0.3), G[3]);
    K.line([0.35, 0.45, 0.32], [0.38, 0.45, -0.1], coral, 3);
  },
  // Open with a pen, then closed with its ribbon out: the journal takes turns, and stays open when still.
  journal(K, t) {
    const { g: G, coral } = K.pal;
    const written = t !== 0 && Math.floor(t / 3500) % 2 === 1;
    K.shadow(0, 0, 0, 1.4, 0.14);
    if (!written) {
      K.box(-1.0, -0.66, 0, 2.0, 1.32, 0.06, G[6], { flat: true });
      K.box(-0.95, -0.6, 0.06, 0.93, 1.2, 0.1, G[1]);
      K.box(0.02, -0.6, 0.06, 0.93, 1.2, 0.1, G[0]);
      lines(K, -0.8, -0.15, -0.35, 4, 0.17, 0.22, G[3]);
      K.line([0.15, -0.35, 0.17], [0.5, -0.35, 0.17], G[4], 1);
      K.line([0.4, 0.95, 0.04], [1.2, 0.3, 0.04], G[7], 3.5).line([0.4, 0.95, 0.04], [0.32, 1.02, 0.04], coral, 2);
    } else {
      K.box(-0.5, -0.66, 0, 1.0, 1.32, 0.26, G[5]);
      K.box(-0.46, -0.62, 0.02, 0.96, 1.26, 0.2, G[1], { flat: true });
      K.box(-0.5, -0.66, 0.26, 1.0, 1.32, 0.04, G[5]);
      K.line([0.1, 0.66, 0.3], [0.12, 0.66, -0.15], coral, 3);
      K.line([0.7, 0.75, 0.04], [1.3, 0.2, 0.04], G[7], 3.5);
    }
  },
};

const BOARDS: Record<BoardTemplateObject, Draw> = {
  // The easel of the Whiteboards empty state: a blank board is the board itself.
  blank(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0.1, 0, 1.6);
    K.line([0, -0.6, 0], [0, -0.02, 1.95], G[6], 3);
    K.box(-0.95, 0, 0.8, 1.9, 0.08, 1.25, G[1]);
    K.line([-0.75, 0.4, 0], [-0.55, 0.12, 0.8], G[6], 3).line([0.75, 0.4, 0], [0.55, 0.12, 0.8], G[6], 3);
    K.box(-0.95, 0.08, 0.72, 1.9, 0.22, 0.08, G[5]);
    K.line([0.15, 0.2, 0.84], [0.55, 0.2, 0.84], coral, 4);
  },
  mood(K) {
    const { g: G, coral, coralLight } = K.pal;
    K.shadow(0, 0.1, 0, 1.3, 0.14);
    K.box(-0.95, 0, 0.0, 1.9, 0.12, 1.5, mix(G[3], coralLight, 0.12));
    const swatches = [[-0.75, 0.25, 0.45, 0.4, G[5]], [-0.2, 0.75, 0.4, 0.5, G[1]], [0.35, 0.2, 0.45, 0.45, coral], [-0.7, 0.6, 1.0, 0.3, G[0]], [0.3, 0.75, 1.05, 0.25, G[4]]] as const;
    for (const [x, z, w, h, col] of swatches) card(K, x, 0.13, z, w, h, col);
  },
  // Three blocks round a coral decision diamond.
  flow(K) {
    const { g: G, coral, coralDeep } = K.pal;
    K.shadow(0, 0, 0, 1.6, 0.1);
    K.line([-0.75, -0.5, 0.15], [0, 0, 0.15], G[5], 1.5).line([0, 0, 0.15], [0.75, 0.5, 0.15], G[5], 1.5).line([0, 0, 0.15], [0.7, -0.6, 0.15], G[5], 1.5);
    K.box(-1.05, -0.75, 0, 0.6, 0.5, 0.3, G[2]);
    K.box(0.45, 0.25, 0, 0.6, 0.5, 0.3, G[2]);
    K.box(0.45, -0.85, 0, 0.5, 0.45, 0.3, G[3]);
    const top = rect(0, 0, 0.3, 0.25, 0.25, Math.PI / 4);
    const [b0, b1, b2, b3] = rect(0, 0, 0, 0.25, 0.25, Math.PI / 4);
    const [t0, t1, t2, t3] = top;
    K.poly([b0, b1, t1, t0], coralDeep);
    K.poly([b1, b2, t2, t1], coral);
    K.poly([b2, b3, t3, t2], coralDeep);
    K.poly(top, material(coral, K.pal).t);
  },
  kanban(K) {
    const { g: G, coralLight } = K.pal;
    const greys = [G[2], G[3], G[4]] as const;
    K.shadow(0, 0.1, 0, 1.3, 0.14);
    K.box(-1.0, 0, 0, 2.0, 0.1, 1.5, G[1]);
    for (let col = 0; col < 3; col++) {
      K.line([-0.35 + col * 0.67, 0.11, 0.1], [-0.35 + col * 0.67, 0.11, 1.4], G[3], 1);
      for (let r = 0; r < 3 - col; r++) {
        const x = -0.88 + col * 0.67;
        const z = 1.05 - r * 0.38;
        card(K, x, 0.11, z, 0.42, 0.3, col === 1 && r === 0 ? coralLight : (greys[(r + col) % 3] ?? G[2]));
      }
    }
  },
  mind(K) {
    const { g: G, coral } = K.pal;
    K.shadow(0, 0, 0, 1.5, 0.12);
    const nodes = [[0.9, -0.3, 0.2, G[3]], [-0.8, 0.4, 0.2, G[3]], [0.3, 0.85, 0.2, G[4]], [-0.4, -0.85, 0.2, coral]] as const;
    for (const [x, y] of nodes) K.line([0, 0, 0.3], [x, y, 0.2], G[4], 1.5);
    for (const [x, y, z, col] of nodes) {
      K.shadow(x, y, 0, 0.28, 0.2);
      K.sphere(x, y, z, 0.18, material(col, K.pal));
    }
    K.sphere(0, 0, 0.32, 0.3, G[2]);
  },
  // Three jars of folded notes, one coral among them.
  retro(K) {
    const G = K.pal.g;
    const jars = [[-0.85, 0.2], [0, 0], [0.85, -0.2]] as const;
    jars.forEach(([x, y], i) => {
      K.shadow(x, y, 0, 0.45, 0.16);
      K.cyl(x, y, 0, 0.3, 0.75, glass(K), { topFill: G[5] });
      for (let k = 0; k < 2 + (i % 2); k++) {
        K.poly(rect(x + (k - 0.5) * 0.12, y, 0.75 + k * 0.08, 0.1, 0.03, 0.3 * k), i === 1 && k === 0 ? K.pal.coralLight : G[0], G[3]);
      }
    });
  },
};

// Each set's table and its blank, for ids it does not know.
const SETS: Record<'bases' | 'pages' | 'boards', { table: Readonly<Record<string, Draw>>; blank: Draw }> = {
  bases: { table: BASES, blank: BASES.blank },
  pages: { table: PAGES, blank: PAGES.blank },
  boards: { table: BOARDS, blank: BOARDS.blank },
};

// An object's outline is measured once, still (t = 0); the padding leaves room for what moves and for the shadow.
const OUTLINES = new WeakMap<Draw, Outline>();
const PAD = 0.12;

/** Draws a template's object to fill w x h, centred by its own outline. */
export function drawTemplateObject(ctx: CanvasRenderingContext2D, w: number, h: number, pal: ClayPalette, set: 'bases' | 'pages' | 'boards', id: string, t: number): void {
  const { table, blank } = SETS[set];
  const draw = (Object.hasOwn(table, id) ? table[id] : undefined) ?? blank;
  let outline = OUTLINES.get(draw);
  if (!outline) {
    outline = outlineOf((K) => draw(K, 0), pal);
    OUTLINES.set(draw, outline);
  }
  const { ox, oy, s } = fitTo(outline, w, h, PAD);
  draw(new Clay(ctx, ox, oy, s, pal), t);
}
