/**
 * @file anchor.ts
 * @description Where a floating panel opens: at a point (a right click) or under a button. `anchorOf` reads a button's box.
 * Used by: FloatingPanel and everything that opens a menu or picker.
 */

/** Where a panel opens: at a point (a right click), or below a button's box. */
export interface PanelAnchor {
  x: number;
  y: number;
  /** The button's box; the panel opens under it, aligned to its left edge (or its right edge when it would overflow). */
  rect?: { left: number; right: number; top: number; bottom: number };
}

/** The anchor for an element's box. */
export function anchorOf(element: Element): PanelAnchor {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.bottom + 4, rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } };
}
