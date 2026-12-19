/**
 * @file ItemMenuZone.tsx
 * @description Wraps a card on an overview page (Home, Pages home, the Whiteboards gallery, the Bases list) so the item's menu opens on right-click, on a long press and from a `…` button that appears on hover and keyboard focus (always shown, 44 px, on a touch screen). The button names the item as the card does, without a native extension. The menu itself is the shared one (itemMenuStore, ItemOverlays).
 * Used by: JumpBackIn, PagesLanding, WhiteboardsLanding, BasesLanding.
 */
import { useCallback, type ReactNode } from 'react';
import { RowMenuButton } from '@/items/children/parts';
import type { Item } from '@/items/types';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemMenuHandlers } from './useItemMenuHandlers';

interface ItemMenuZoneProps {
  item: Item;
  children: ReactNode;
  className?: string;
}

export function ItemMenuZone({ item, children, className = '' }: ItemMenuZoneProps) {
  const items = useCallback(() => [item], [item]);
  const handlers = useItemMenuHandlers(items);
  return (
    <div {...handlers} className={`group/item relative ${className}`}>
      {children}
      <RowMenuButton
        item={item}
        context="app"
        onOpen={(anchor) => useItemMenuStore.getState().open('menu', [item], anchor)}
        // A finger has no hover: on a touch screen the button shows and is a 44 px target.
        className="absolute right-2 top-2 bg-[var(--paper)] opacity-0 shadow-[var(--shadow-card)] focus-visible:opacity-100 group-hover/item:opacity-100 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:opacity-100"
      />
    </div>
  );
}
