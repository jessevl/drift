/**
 * @file treeKeys.ts
 * @description The data of a tree row and the keyboard rules of a tree: where focus goes, or which row opens or closes, for each key.
 * Ported from planneer@a73f6b2:frontend/src/components/layout/TreeSection.tsx (the keyboard handling)
 *
 * Pure, so the rules can be tested without rendering.
 * Used by: the Tree component and the tree row builders.
 */
import type { ReactNode } from 'react';
import type { ItemType } from '@/generated/itemTypes';
import type { Item } from '@/items/types';
import type { DropTargetSpec } from '@/items/dnd/useItemDnd';

export interface TreeRowData {
  /** Unique within the tree. */
  key: string;
  depth: number;
  label: string;
  /** Set when the label is an item's name, so its extension is drawn dimmed. */
  nameType?: ItemType;
  /** Where the row leads. A row without a path only toggles (a group). */
  href?: string;
  icon?: ReactNode;
  /** Whether the row can be opened; undefined for a leaf. */
  expanded?: boolean;
  onToggle?: () => void;
  count?: number;
  /** The count as written when it is capped ("999+"). */
  countLabel?: string;
  /** What the count counts, as a tooltip ("42 open tasks due today or overdue"). */
  countTitle?: string;
  /** A coral pill for a smart folder that needs attention; a plain number otherwise. */
  countStyle?: 'attention' | 'quiet';
  /** Makes the row an album: dragged photos are added to it as references. */
  albumDrop?: Item;
  current?: boolean;
  /** A page whose subpages are hidden in the sidebar: no chevron, a mark with how many there are. */
  hiddenSubpages?: number;
  /** The item the row stands for: right-click (or Shift+F10) opens its item menu. */
  item?: Item;
  /** What dragging the row moves, when that is not `item` (a page with subpages drags its folder). */
  dragItem?: Item;
  /** Makes the row a drop target for dragged items (a drive folder). */
  drop?: DropTargetSpec;
  /** Lets the row be reordered among its siblings: by dropping a sibling on its top or bottom edge, and by Move up and Move down. */
  reorder?: {
    /** The drag item ids of the row's siblings (itself included), in display order. */
    siblingIds: readonly string[];
    /** The id the row's drag moves (its `dragItem`). */
    id: string;
    onReorder: (movedId: string, targetId: string, position: 'before' | 'after') => void;
    onMove: (direction: 'up' | 'down') => void;
  };
  /** Runs when the pointer enters or presses the row: what it opens is fetched ahead (an album's code and first photos). */
  onWarm?: () => void;
  /** Makes the row a drop target for dragged tasks (a task list): dropping moves them to the list. */
  taskDrop?: { listId: string; name: string };
}

/** The row to focus for a key press: its index among the rows, or null to do nothing. */
export function nextFocusIndex(rows: readonly TreeRowData[], index: number, key: string): { focus: number | null; toggle: 'expand' | 'collapse' | null } {
  const row = rows[index];
  if (!row) return { focus: null, toggle: null };
  const isOpenable = row.expanded !== undefined;

  switch (key) {
    case 'ArrowDown':
      return { focus: Math.min(index + 1, rows.length - 1), toggle: null };
    case 'ArrowUp':
      return { focus: Math.max(index - 1, 0), toggle: null };
    case 'Home':
      return { focus: 0, toggle: null };
    case 'End':
      return { focus: rows.length - 1, toggle: null };
    case 'ArrowRight':
      if (isOpenable && !row.expanded) return { focus: null, toggle: 'expand' };
      if (isOpenable && row.expanded && (rows[index + 1]?.depth ?? 0) > row.depth) return { focus: index + 1, toggle: null };
      return { focus: null, toggle: null };
    case 'ArrowLeft': {
      if (isOpenable && row.expanded) return { focus: null, toggle: 'collapse' };
      for (let i = index - 1; i >= 0; i--) {
        if ((rows[i]?.depth ?? row.depth) < row.depth) return { focus: i, toggle: null };
      }
      return { focus: null, toggle: null };
    }
    default:
      return { focus: null, toggle: null };
  }
}


/** Whether a key press asks for the context menu: the Menu key, or Shift+F10. */
export function isContextMenuKey(event: { key: string; shiftKey: boolean }): boolean {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}
