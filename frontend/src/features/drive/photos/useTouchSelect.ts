/**
 * @file useTouchSelect.ts
 * @description Selecting photos by touch, the way Drive's phone rows do and as in Google Photos: a long press on a tile selects it, and the finger then dragged across other tiles selects them too (the page does not scroll during that drag); once something is selected a tap toggles (the tile already does that while `selecting`). A mouse right click still opens the photo menu; a long press never does, so one gesture means one thing on a phone.
 * Used by: PhotoTile.
 */
import { useCallback, useEffect, useRef, type MouseEvent } from 'react';
import { useLongPress } from '@frameer/hooks/useLongPress';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useSelectionStore } from '@/stores/selectionStore';
import type { Item } from '@/items/types';

/** The id of the photo under a point, or null. */
function photoAt(x: number, y: number): string | null {
  const tile = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-photo-id]');
  return tile?.dataset.photoId ?? null;
}

export function useTouchSelect(item: Item, menuItems: () => readonly Item[], onSelected?: () => void) {
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  const add = useCallback((id: string) => {
    const store = useSelectionStore.getState();
    const ref = { type: 'file' as const, id };
    if (!store.isSelected(ref)) store.toggle(ref);
  }, []);

  const startDrag = useCallback(() => {
    stopDrag.current?.();
    // Native and not passive: only a listener that may cancel the scroll can keep the page still while the finger sweeps.
    const move = (event: globalThis.TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) return;
      if (event.cancelable) event.preventDefault();
      const id = photoAt(touch.clientX, touch.clientY);
      if (id) add(id);
    };
    const end = () => {
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', end);
      document.removeEventListener('touchcancel', end);
      stopDrag.current = null;
    };
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', end);
    stopDrag.current = end;
  }, [add]);

  const press = useLongPress({
    onLongPress: () => {
      add(item.id);
      onSelected?.();
      startDrag();
    },
  });

  return {
    onTouchStart: press.longPressHandlers.onTouchStart,
    onTouchMove: press.longPressHandlers.onTouchMove,
    onTouchEnd: press.longPressHandlers.onTouchEnd,
    onTouchCancel: press.longPressHandlers.onTouchCancel,
    /** Right click and the Menu key open the menu; the contextmenu a touch long press raises is the selection's, not the menu's. */
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      const touch = (event.nativeEvent as PointerEvent).pointerType === 'touch';
      if (touch) return;
      const list = [...menuItems()];
      if (list.length > 0) useItemMenuStore.getState().open('menu', list, { x: event.clientX, y: event.clientY });
    },
    /** Swallows the click that follows a long press, so the link under the finger does not open. */
    onClickCapture: (event: MouseEvent) => {
      if (press.consumeLongPress()) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}
