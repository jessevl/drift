/**
 * @file boardDots.ts
 * @description The whiteboard's dots: a quiet dot grid under the board that moves with its pan and zoom, and comes up a little around the pointer, like light from a desk lamp; when the pointer stops or leaves, the dots settle back. Nothing else changes: no sheet, no fade at the edges.
 *
 * Used by: Pictures (the whiteboard, under Excalidraw's transparent canvas).
 */
import type { ClayPalette } from '@frameer/clay/clay';
import { mix } from '@frameer/icons/palette';

/** The board's view: screen = (scene + scroll) × zoom. */
export interface BoardView {
  scrollX: number;
  scrollY: number;
  zoom: number;
}

/** Where the pointer is on the board (scene coordinates), and when it last moved. */
export interface BoardPointer {
  x: number;
  y: number;
  at: number;
}

/** Scene units between dots. */
export const DOT_GAP = 24;
/** How far around the pointer the dots come up, in screen pixels. */
const REACH = 150;
/** How long the dots stay up after the pointer stops, and how long they take to settle. */
const HOLD_MS = 1200;
const SETTLE_MS = 900;

/** How much the dots near the pointer are up, 0 to 1: full while it moves, settling after it stops. */
export function lift(pointer: BoardPointer | null, now: number): number {
  if (!pointer) return 0;
  const still = now - pointer.at;
  if (still <= HOLD_MS) return 1;
  return Math.max(0, 1 - (still - HOLD_MS) / SETTLE_MS);
}

/**
 * Draws the grid to fill w x h. Dots thin out when zoomed far out (a dot every second or fourth step), so the grid
 * never turns into a texture. Returns true while the dots near the pointer are still settling.
 */
export function drawBoardDots(ctx: CanvasRenderingContext2D, w: number, h: number, pal: ClayPalette, view: BoardView, pointer: BoardPointer | null, now: number, reduced: boolean): boolean {
  const G = pal.g;
  let gap = DOT_GAP * view.zoom;
  while (gap < 14) gap *= 2;
  const ox = (((view.scrollX * view.zoom) % gap) + gap) % gap;
  const oy = (((view.scrollY * view.zoom) % gap) + gap) % gap;
  const up = reduced ? 0 : lift(pointer, now);
  const px = pointer ? (pointer.x + view.scrollX) * view.zoom : -1e6;
  const py = pointer ? (pointer.y + view.scrollY) * view.zoom : -1e6;
  const rest = pal.dark ? mix(G[2], G[3], 0.5) : G[3];
  const lit = pal.dark ? G[0] : G[5];
  const base = Math.max(0.8, Math.min(1.3, view.zoom));
  for (let y = oy; y < h; y += gap) {
    for (let x = ox; x < w; x += gap) {
      const d = Math.hypot(x - px, y - py);
      const near = up > 0 && d < REACH ? up * (1 - d / REACH) ** 2 : 0;
      ctx.beginPath();
      ctx.arc(x, y, base * (1 + near * 0.6), 0, Math.PI * 2);
      ctx.fillStyle = near > 0.02 ? mix(rest, lit, near) : rest;
      ctx.fill();
    }
  }
  return up > 0;
}
