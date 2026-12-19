/**
 * @file OpenItemPeople.tsx
 * @description Who else has the open item open, as an avatar stack in the docked bar. Opening an item announces this person to the others (the presence layer in `src/sync/presence`); nothing shows while you are alone.
 *
 * Used by: DockedBar.
 */
import { useLocation } from '@tanstack/react-router';
import { isContainerType } from '@/items/registry';
import { AvatarStack } from '@/items/ui/AvatarStack';
import { useItemById } from '@/items/useItemById';
import { usePresence } from '@/sync/presence/usePresence';
import { itemIdOfPath } from './views';

export function OpenItemPeople() {
  const { pathname } = useLocation();
  const itemId = itemIdOfPath(pathname);
  const item = useItemById(itemId);
  // A folder is not "open" the way a page or a board is.
  const { people } = usePresence(item && isContainerType(item.type) ? null : itemId);
  return <AvatarStack people={people} label="People here" testId="open-item-people" />;
}
