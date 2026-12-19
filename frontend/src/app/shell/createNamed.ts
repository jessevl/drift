/**
 * @file createNamed.ts
 * @description "Create page “q”": makes an item with the name the user typed when the search found no exact match, in the folder its kind lives in (Pages, Tasks, Whiteboards), or in a folder the caller names. The server adds a number when the name is taken.
 * Based on planneer@a73f6b2:frontend/src/components/common/CommandPalette.tsx (the "Create page / task" entries)
 *
 * A new page is not made a subpage of the open page: that would turn the page being edited into a page folder under the user's hands. New pages go to their system folder unless the caller says otherwise.
 * Used by: the command palette, ItemPicker, the `@` mention menu.
 */
import type { ItemType } from '@/generated/itemTypes';
import { matchRank } from '@/features/search/paletteEntries';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { DEFAULT_DOCS, resolveSystemFolderId } from './createActions';

/** The item types that can be made from a typed name. */
export type NamedType = 'page' | 'tasks' | 'whiteboard';

const SYSTEM_OF: Record<NamedType, string> = { page: 'pages', tasks: 'tasks', whiteboard: 'whiteboards' };

export const NAMED_LABELS: Record<NamedType, string> = { page: 'page', tasks: 'task list', whiteboard: 'whiteboard' };

/** The types to offer, in order, limited to the ones a picker accepts (all when it has no filter). */
export function namedTypesFor(types?: readonly ItemType[]): NamedType[] {
  return (['page', 'tasks', 'whiteboard'] as const).filter((type) => !types || types.includes(type));
}

/** Whether the typed name is already the name of one of the items (so offering to create it again would be noise). */
export function hasExactName(names: readonly string[], typed: string): boolean {
  return names.some((name) => matchRank(name, typed) === 0);
}

/** Creates the item and returns it. `parent` overrides the kind's system folder. */
export async function createNamedItem(type: NamedType, name: string, parent?: string): Promise<Item> {
  const store = useItemsStore.getState();
  const folder = parent ?? (await resolveSystemFolderId(SYSTEM_OF[type]));
  return store.createItem({ type, name: name.trim(), parent: folder, doc: DEFAULT_DOCS[type] });
}
