/**
 * @file useItemMenuHandlers.ts
 * @description The two ways to open an item's context menu without a pointer device's right button: the browser's context-menu event (right click, the Menu key) and a touch long press. Both open the shared item menu (itemMenuStore) at the pointer, for the given items.
 * Used by: ItemMenuZone (cards on overview pages), the photo tiles.
 */
import { useCallback, useRef, type MouseEvent, type TouchEvent } from 'react';
import { useLongPress } from '@frameer/hooks/useLongPress';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import type { Item } from '@/items/types';

export function useItemMenuHandlers(items: () => readonly Item[]) {
  const point = useRef({ x: 0, y: 0 });
  const open = useCallback(
    (anchor: { x: number; y: number }) => {
      const list = [...items()];
      if (list.length > 0) useItemMenuStore.getState().open('menu', list, anchor);
    },
    [items],
  );
  const press = useLongPress({ onLongPress: () => open(point.current) });

  return {
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      open({ x: event.clientX, y: event.clientY });
    },
    onTouchStart: (event: TouchEvent) => {
      const touch = event.touches[0];
      if (touch) point.current = { x: touch.clientX, y: touch.clientY };
      press.longPressHandlers.onTouchStart(event);
    },
    onTouchMove: press.longPressHandlers.onTouchMove,
    onTouchEnd: press.longPressHandlers.onTouchEnd,
    onTouchCancel: press.longPressHandlers.onTouchCancel,
    /** Swallows the click that follows a long press, so the link under the finger does not open. */
    onClickCapture: (event: MouseEvent) => {
      if (press.consumeLongPress()) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}
