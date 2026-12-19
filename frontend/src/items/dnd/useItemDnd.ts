/**
 * @file useItemDnd.ts
 * @description Drag-and-drop for items: `dragSourceProps` makes a row, tile or tree row draggable (dragging a selected item drags the whole selection), and `useDropTarget` makes a folder row, tile, tree row or breadcrumb crumb accept a drop. Dropping moves; Alt+drop copies; hovering over a folder for 600 ms opens it.
 * Ported from planneer@a73f6b2:frontend/src/hooks/useTreeDragAndDrop.ts
 *
 * Items are moved between containers (any
 * view), so the state is in `dragStore` and the validation in `dropRules`. Files dragged in from outside the browser are
 * uploaded into the folder they are dropped on (`externalDrop` hands them to the upload host).
 * Used by: ChildrenView rows and tiles, the drive pane's tree rows, the breadcrumb crumbs.
 */
import type { DragEvent } from 'react';
import type { Item } from '@/items/types';
import { dropExternalFiles } from '@/lib/externalDrop';
import { useDragStore } from '@/stores/dragStore';
import { copyItemsTo, moveItemsTo, movePagesOnto } from '../actions/operations';
import { answerDrop, liftCard } from './dragLayer';
import { hasLeftContainer, isFileDrag, ITEMS_DRAG_TYPE } from './dragUtils';
import { dropRefusal, type DropContainer } from './dropRules';
import { useSpringTimer } from './useSpringTimer';

/** How long the pointer rests on a folder before it opens, in milliseconds. */
export const HOVER_OPEN_MS = 600;

/** Props to spread on the element that is dragged. */
export interface DragSourceProps {
  /** System folders cannot be moved, so they are not draggable. */
  draggable: boolean;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
}

/**
 * Makes an element a drag source. `itemsFor` says what is dragged when this item is picked up: the whole selection when
 * the item is part of it, else just the item.
 */
export function dragSourceProps(item: Item, itemsFor: (item: Item) => Item[]): DragSourceProps {
  return {
    draggable: item.system === '',
    onDragStart: (event) => {
      const items = itemsFor(item);
      event.dataTransfer.effectAllowed = 'copyMove';
      event.dataTransfer.setData(ITEMS_DRAG_TYPE, JSON.stringify(items.map((i) => i.id)));
      event.dataTransfer.setData('text/plain', items.map((i) => i.name).join('\n'));
      liftCard(event, items.map((i) => i.name));
      useDragStore.getState().start(items);
    },
    onDragEnd: () => useDragStore.getState().end(),
  };
}

/** What a drop target is: a folder, or the workspace root. */
export interface DropTargetSpec {
  /** The folder id; '' is the workspace root. */
  id: string;
  /** The name the drop hint shows ("Move 3 items to Kitchen"). */
  name: string;
  /** The container's type and path, for the rules; null for the root. */
  container: DropContainer;
  /** Set when the target is a plain page: dropping promotes it to a page folder and moves the pages into it (a copy is a move). */
  promotePage?: boolean;
  /** Called after the pointer rested on the target for 600 ms. */
  onHoverOpen?: () => void;
}

/** Props to spread on a drop target, and whether an item drag is hovering over it. */
export interface DropTargetProps {
  onDragEnter: (event: DragEvent) => void;
  onDragOver: (event: DragEvent) => void;
  onDragLeave: (event: DragEvent) => void;
  onDrop: (event: DragEvent) => void;
}

export function useDropTarget(spec: DropTargetSpec): DropTargetProps & { hovered: boolean; refused: boolean; opening: boolean } {
  const { id, name, container, onHoverOpen, promotePage } = spec;
  const hovered = useDragStore((s) => s.target?.id === id);
  const refused = useDragStore((s) => s.target?.id === id && s.target.refusal !== null);

  const spring = useSpringTimer(HOVER_OPEN_MS, onHoverOpen);

  const over = (event: DragEvent) => {
    const store = useDragStore.getState();
    if (store.items.length === 0) {
      // Files from outside the browser are uploaded into this folder.
      if (isFileDrag(event)) {
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'copy';
        store.setExternal(true);
        store.setTarget({ id, name, refusal: null, upload: true });
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const copy = !promotePage && event.altKey;
    const refusal = dropRefusal(store.items, container, copy);
    event.dataTransfer.dropEffect = refusal ? 'none' : copy ? 'copy' : 'move';
    store.setCopy(copy);
    store.setTarget({ id, name, refusal });
    if (!refusal) spring.arm();
  };

  const leave = (event: DragEvent) => {
    if (!hasLeftContainer(event)) return;
    spring.cancel();
    const store = useDragStore.getState();
    if (store.target?.id === id) store.setTarget(null);
  };

  const drop = (event: DragEvent) => {
    spring.cancel();
    const store = useDragStore.getState();
    if (store.items.length === 0) {
      if (isFileDrag(event)) {
        event.preventDefault();
        event.stopPropagation();
        store.end();
        dropExternalFiles(event.dataTransfer, id);
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const copy = !promotePage && (event.altKey || store.copy);
    const items = store.items;
    const refusal = dropRefusal(items, container, copy);
    store.end();
    if (refusal) return;
    answerDrop(event, items.length);
    void (promotePage ? movePagesOnto(items, id) : copy ? copyItemsTo(items, id) : moveItemsTo(items, id));
  };

  return { onDragEnter: over, onDragOver: over, onDragLeave: leave, onDrop: drop, hovered, refused, opening: spring.armed };
}
