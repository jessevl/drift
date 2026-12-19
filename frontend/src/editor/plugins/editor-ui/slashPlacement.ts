/**
 * @file slashPlacement.ts
 * @description Where the slash menu goes: its left edge at the caret, below the caret when there is room and above it when there is not, always inside the viewport and under the docked bar. Pure, so the flip is tested without a browser.
 *
 * Used by: SlashList (which measures the caret and the menu and applies the result).
 */

export interface CaretRect {
  left: number;
  top: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Placement {
  left: number;
  top: number;
  side: 'below' | 'above';
}

/** Space kept between the menu and the caret, and between the menu and the viewport edges. */
const GAP = 8;
const PAD = 10;

/** `topInset` is the height of what covers the top of the viewport (the docked bar). */
export function placeMenu(caret: CaretRect, menu: Size, viewport: Size, topInset = 0): Placement {
  const left = Math.max(PAD, Math.min(caret.left, viewport.width - menu.width - PAD));
  const minTop = topInset + PAD;
  const maxTop = viewport.height - menu.height - PAD;
  const below = caret.bottom + GAP;
  const above = caret.top - GAP - menu.height;
  if (below <= maxTop) return { left, top: below, side: 'below' };
  if (above >= minTop) return { left, top: above, side: 'above' };
  // Neither side has room for the whole menu: take the roomier side and keep the menu inside the viewport.
  const roomBelow = viewport.height - caret.bottom;
  const roomAbove = caret.top - topInset;
  const side = roomBelow >= roomAbove ? 'below' : 'above';
  return { left, top: Math.max(minTop, Math.min(side === 'below' ? below : above, maxTop)), side };
}
