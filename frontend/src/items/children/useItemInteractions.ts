/**
 * @file useItemInteractions.ts
 * @description The handlers every row and tile has in common: select on click, open on double click, the context menu, drag, and (for folders) being a drop target. Returns the props to spread on the element plus the states the look depends on.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageRow.tsx (the interaction wiring)
 *
 * Used by: the table, list, grid and cards modes and the board.
 */
import type { MouseEvent } from 'react';
import { getTypeDef, isContainerType } from '@/items/registry';
import type { Item } from '@/items/types';
import { useSmartDropTarget } from '@/items/smart/useSmartDropTarget';
import { useDropTarget } from '@/items/dnd/useItemDnd';
import { useDragStore } from '@/stores/dragStore';
import { itemDomId, useChildren } from './ChildrenContext';
import { cancelPrefetch, schedulePrefetch } from './prefetch';

export function useItemInteractions(item: Item) {
  const ctx = useChildren();
  const container = isContainerType(item.type);
  // A type that accepts pages takes drops: folders, and plain pages (which a drop turns into page folders).
  const droppable = getTypeDef(item.type).canAccept('page');
  const dnd = useDropTarget({
    id: item.id,
    name: item.name,
    container: { id: item.id, type: item.type, path: item.path, index: item.index },
    promotePage: !container && droppable,
    onHoverOpen: () => ctx.open(item),
  });
  // A smart folder row takes a drop too: it applies what the folder's rules can set (never a move).
  const smartDnd = useSmartDropTarget(item.type === 'smart' ? { key: item.id, name: item.name.replace(/\.dsmart$/i, ''), question: { id: item.id } } : null);
  const selected = ctx.selected.has(item.id);
  // The things being dragged fade to 40% until the drop (styles/dnd.css).
  const dragSource = useDragStore((s) => s.items.length > 0 && s.items.some((dragged) => dragged.id === item.id));
  const dropHovered = (droppable && dnd.hovered && !dnd.refused) || (smartDnd?.hovered === true && !smartDnd.refused);

  const props = {
    id: itemDomId(item.id),
    'data-item-id': item.id,
    'data-active': ctx.activeId === item.id ? 'true' : undefined,
    'aria-selected': selected,
    'data-drag-source': dragSource ? 'true' : undefined,
    'data-dropping': dropHovered ? 'true' : undefined,
    'data-drop-hint': smartDnd ? 'Apply' : 'Move inside',
    onClick: (event: MouseEvent) => ctx.click(item, event),
    onDoubleClick: () => ctx.open(item),
    // A folder the pointer rests on loads its listing, so opening it finds the rows already there.
    ...(container ? { onPointerEnter: () => schedulePrefetch(item), onPointerLeave: () => cancelPrefetch(item.id) } : {}),
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      ctx.openMenu(item, { x: event.clientX, y: event.clientY });
    },
    ...ctx.dragSource(item),
    ...(smartDnd ? smartDnd.handlers : {}),
    ...(droppable ? { onDragEnter: dnd.onDragEnter, onDragOver: dnd.onDragOver, onDragLeave: dnd.onDragLeave, onDrop: dnd.onDrop } : {}),
  };

  return { props, selected, dropHovered, dropRefused: (droppable && dnd.refused) || smartDnd?.refused === true, dropOpening: container && dnd.opening, ctx };
}
