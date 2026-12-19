/**
 * @file cellNames.ts
 * @description Installs the names behind the ids of member, relation and link cells for `cellText` (format.ts), read from the stores: workspace people, the titles of related rows, and the items of the workspace. So the clipboard, the browser-built exports and every text of a cell write "Ada Lovelace" and "Q3 plan" instead of raw ids; an id whose name is not loaded yet is written as it is.
 * Used by: the base view (installs it once).
 */
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { useRelatedRowsStore } from '@/stores/relatedRowsStore';
import { baseName } from '@/items/registry';
import { setCellNames } from './format';

let installed = false;

/** Installs the resolver once. */
export function installCellNames(): void {
  if (installed) return;
  installed = true;
  setCellNames({
    member: (id) => usePeopleStore.getState().names[id],
    row: (base, id) => useRelatedRowsStore.getState().titles[base]?.[id] || undefined,
    item: (id) => {
      const item = useItemsStore.getState().byId[id];
      return item && !item.deleted ? baseName(item) : undefined;
    },
  });
}
