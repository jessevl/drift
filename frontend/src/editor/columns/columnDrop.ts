/**
 * @file columnDrop.ts
 * @description Where a block dragged over a page with columns would drop, on the page's DOM: beside a block (its left or right edge, or
 * the margin next to it: a new column), into a column (above or below a block in it, or in the column's free space), or nowhere (the
 * editor's own drop between blocks then applies). Editor-neutral: each editor passes its block elements and how to read their ids.
 * Used by: page-editor's block drag (page-editor/columns/columnDrag).
 * Ported from planneer@a73f6b2:frontend/src/components/pages/SideDropIndicator.tsx (the drop detection)
 */
import type { ColumnsMetadata } from './rowLayout';
import { MAX_COLUMNS } from './rowLayout';

export type DropPending =
  | { type: 'new-column'; targetBlockId: string; side: 'left' | 'right' }
  | { type: 'into-column'; targetBlockId: string; groupId: string; columnIndex: number; position: 'above' | 'below' };

// ============================================================================
// CONSTANTS
// ============================================================================

/** Vertical tolerance (px) — pointer can be slightly above/below a block and still match */
const Y_TOLERANCE_PX = 10;
/** Edge zone extending outside the block (into the page margin) in px */
const OUTER_EDGE_PX = 60;

// ============================================================================
// HELPERS
// ============================================================================

export function detectEdge(pointerX: number, rect: DOMRect): 'left' | 'right' | null {
  if (pointerX < rect.left && pointerX >= rect.left - OUTER_EDGE_PX) return 'left';
  if (pointerX > rect.right && pointerX <= rect.right + OUTER_EDGE_PX) return 'right';
  return null;
}

/** Check if adding a column to the block's group would exceed MAX_COLUMNS */
export function isAtColumnLimit(blockId: string, meta: ColumnsMetadata): boolean {
  const entry = meta.blocks[blockId];
  if (!entry) return false;
  const group = meta.groups[entry.groupId];
  return group ? group.columnCount >= MAX_COLUMNS : false;
}

export interface DropResult {
  found: DropPending | null;
  indicator: IndicatorState | null;
}

/**
 * Pure function: Given pointer position and DOM elements, determine the drop
 * target and indicator placement. Runs through 4 phases:
 *   1. Direct block hit (edge → new-column, center → into-column)
 *   2. Column container gap (above/below blocks in a column)
 *   3. Outer-margin fallback (nearest block in margin zone)
 */
export function findDropTarget(
  px: number,
  py: number,
  blockEls: Iterable<HTMLElement>,
  draggedIds: readonly string[],
  meta: ColumnsMetadata,
  idOf: (el: HTMLElement) => string | null = (el) => el.getAttribute('data-column-block-id'),
  root: ParentNode = document,
): DropResult {
  // Phase 1: Direct block hit
  for (const el of blockEls) {
    const blockId = idOf(el);
    if (!blockId || draggedIds.includes(blockId)) continue;

    const rect = el.getBoundingClientRect();
    if (py < rect.top - Y_TOLERANCE_PX || py > rect.bottom + Y_TOLERANCE_PX) continue;
    if (px < rect.left - OUTER_EDGE_PX || px > rect.right + OUTER_EDGE_PX) continue;

    const side = detectEdge(px, rect);
    if (side) {
      const blocked = isAtColumnLimit(blockId, meta);
      return {
        found: { type: 'new-column', targetBlockId: blockId, side },
        indicator: {
          type: 'vertical', top: rect.top,
          left: side === 'left' ? rect.left - 3 : rect.right - 3,
          width: 6, height: rect.height, blocked,
        },
      };
    }

    const blockEntry = meta.blocks[blockId];
    if (blockEntry) {
      const position: 'above' | 'below' = py < rect.top + rect.height / 2 ? 'above' : 'below';
      return {
        found: { type: 'into-column', targetBlockId: blockId, groupId: blockEntry.groupId, columnIndex: blockEntry.columnIndex, position },
        indicator: {
          type: 'horizontal', top: position === 'above' ? rect.top - 2 : rect.bottom - 2,
          left: rect.left, width: rect.width, height: 3, blocked: false,
        },
      };
    }
    // Full-width block center → no column action
  }

  // Phase 2: Column container gaps (above/below all blocks in a column)
  const containers = root.querySelectorAll<HTMLElement>('[data-column-group-container]');
  for (const container of containers) {
    const cRect = container.getBoundingClientRect();
    if (px < cRect.left || px > cRect.right || py < cRect.top || py > cRect.bottom) continue;

    const colDivs = container.querySelectorAll<HTMLElement>('[data-column-index]');
    for (const colDiv of colDivs) {
      const colRect = colDiv.getBoundingClientRect();
      if (px < colRect.left || px > colRect.right) continue;

      const groupId = colDiv.getAttribute('data-column-group') ?? '';
      const colIdx = Number(colDiv.getAttribute('data-column-index') ?? 0);

      const sorted = [...colDiv.querySelectorAll<HTMLElement>('[data-column-block-id]')]
        .filter(b => !draggedIds.includes(b.getAttribute('data-column-block-id') ?? ''))
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      if (sorted.length === 0) break;

      const firstEl = sorted[0];
      const lastEl = sorted[sorted.length - 1];
      if (!firstEl || !lastEl) break;
      const firstRect = firstEl.getBoundingClientRect();
      const lastRect = lastEl.getBoundingClientRect();

      let targetId: string;
      let pos: 'above' | 'below';
      let indicatorY: number;

      if (py < firstRect.top) {
        targetId = firstEl.getAttribute('data-column-block-id') ?? '';
        pos = 'above'; indicatorY = firstRect.top - 2;
      } else if (py > lastRect.bottom) {
        targetId = lastEl.getAttribute('data-column-block-id') ?? '';
        pos = 'below'; indicatorY = lastRect.bottom - 2;
      } else {
        // Between blocks — find nearest edge
        targetId = firstEl.getAttribute('data-column-block-id') ?? '';
        pos = 'above'; indicatorY = firstRect.top;
        let best = Infinity;
        for (const b of sorted) {
          const bRect = b.getBoundingClientRect();
          const bId = b.getAttribute('data-column-block-id') ?? '';
          if (Math.abs(py - bRect.top) < best) { best = Math.abs(py - bRect.top); targetId = bId; pos = 'above'; indicatorY = bRect.top - 2; }
          if (Math.abs(py - bRect.bottom) < best) { best = Math.abs(py - bRect.bottom); targetId = bId; pos = 'below'; indicatorY = bRect.bottom - 2; }
        }
      }

      return {
        found: { type: 'into-column' as const, targetBlockId: targetId, groupId, columnIndex: colIdx, position: pos },
        indicator: { type: 'horizontal' as const, top: indicatorY, left: colRect.left, width: colRect.width, height: 3, blocked: false },
      };
    }
  }

  // Phase 3: Outer-margin fallback (nearest block in the margin zone)
  let bestEl: HTMLElement | null = null;
  let bestDist = Infinity;
  let bestSide: 'left' | 'right' | null = null;

  for (const el of blockEls) {
    const blockId = idOf(el);
    if (!blockId || draggedIds.includes(blockId)) continue;

    const rect = el.getBoundingClientRect();
    const side = (px < rect.left && px >= rect.left - OUTER_EDGE_PX) ? 'left'
      : (px > rect.right && px <= rect.right + OUTER_EDGE_PX) ? 'right' : null;
    if (!side) continue;

    const dist = Math.abs(py - (rect.top + rect.bottom) / 2);
    if (dist < bestDist) { bestDist = dist; bestEl = el; bestSide = side; }
  }

  if (bestEl && bestSide) {
    const blockId = idOf(bestEl) ?? '';
    const rect = bestEl.getBoundingClientRect();
    const blocked = isAtColumnLimit(blockId, meta);
    return {
      found: { type: 'new-column', targetBlockId: blockId, side: bestSide },
      indicator: {
        type: 'vertical', top: rect.top,
        left: bestSide === 'left' ? rect.left - 3 : rect.right - 3,
        width: 6, height: rect.height, blocked,
      },
    };
  }

  return { found: null, indicator: null };
}

// ============================================================================
// INDICATOR STATE
// ============================================================================

export interface IndicatorState {
  type: 'vertical' | 'horizontal';
  top: number;
  left: number;
  width: number;
  height: number;
  blocked: boolean; // true when MAX_COLUMNS reached
}

