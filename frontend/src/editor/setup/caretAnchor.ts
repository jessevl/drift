/**
 * @file caretAnchor.ts
 * @description Where a popup under the caret opens: just below the caret's box, or below the focused text block when the caret has no box yet (an empty line).
 * Used by: page-editor's text chrome (the `@` link picker).
 */
import type { PanelAnchor } from '@/items/ui/anchor';

export function caretAnchor(): PanelAnchor | undefined {
  const selection = window.getSelection();
  let rect = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getBoundingClientRect() : null;
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    const active = document.activeElement;
    const block = active instanceof Element ? active.closest('[role="textbox"], [contenteditable="true"]') : null;
    rect = block ? block.getBoundingClientRect() : null;
  }
  if (!rect) return undefined;
  return { x: rect.left, y: rect.bottom + 6, rect: { left: rect.left, right: rect.left + 1, top: rect.top, bottom: rect.bottom + 6 } };
}
