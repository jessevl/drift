/**
 * @file sort.ts
 * @description The sort orders of item listings, as the server applies them, so merged client and server rows keep the server's order.
 * Based on docs/api/items.md (GET /api/folders/{id}/children)
 *
 * Every sort lists plain folders first (page folders sort as files), in both directions, unless the sort says `foldersFirst: false`. Within a group, `name` orders names without regard to case, then the
 * id; descending reverses the names. `updated`, `created`, `size` and `order` order by their key, with the id as the tie-break in the same direction; `kind` orders by type, then name.
 * Used by: the tree selectors, the drive store.
 */
import { isPageFolder } from './pageFolders';
import { isContainerType } from './registry';
import type { Item, SortSpec } from './types';

/** The listing order of an unspecified sort: by name, ascending. */
export const DEFAULT_SORT: SortSpec = { by: 'name', dir: 'asc' };

function compareText(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The natural sort key of a name, as the server builds it (namekey.Natural): folded, every run of digits read as a number (padded to 20), so f2 lists before f10. */
export function naturalKey(name: string): string {
  return name.toLowerCase().replace(/\d+/g, (run) => run.replace(/^0+/, '').padStart(20, '0'));
}

function compareName(a: string, b: string): number {
  const x = naturalKey(a);
  const y = naturalKey(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function compareId(a: Item, b: Item): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** A container that is not a page folder: a page folder is a notebook file and sorts among the files. */
function isPlainFolder(item: Item): boolean {
  return isContainerType(item.type) && !isPageFolder(item);
}

/** A comparator that orders items as the server orders a listing with this sort. */
/** `foldersFirst: false` is for views that interleave folders and pages by hand (the wiki tree). */
export function itemComparator(sort: SortSpec = DEFAULT_SORT, foldersFirst = sort.foldersFirst !== false): (a: Item, b: Item) => number {
  const sign = sort.dir === 'desc' ? -1 : 1;

  // Folders first in every sort and both directions, as the server's two-phase listing does.
  const groups = (a: Item, b: Item): number => (foldersFirst ? Number(isPlainFolder(b)) - Number(isPlainFolder(a)) : 0);

  if (sort.by === 'name') {
    return (a, b) => groups(a, b) || sign * compareName(a.name, b.name) || sign * compareId(a, b);
  }

  const key = (item: Item): number | string => {
    switch (sort.by) {
      case 'updated':
        return item.updated;
      case 'created':
        return item.created;
      case 'kind':
        return item.type;
      case 'size':
        return item.size;
      default:
        return item.order;
    }
  };
  return (a, b) => {
    const x = key(a);
    const y = key(b);
    const primary = x < y ? -1 : x > y ? 1 : 0;
    // Manual order and kind fall back to the name, so equal positions (the default 0) and items of one kind still list in a stable, readable order.
    const secondary = sort.by === 'kind' ? compareName(a.name, b.name) : sort.by === 'order' ? compareText(a.name, b.name) : 0;
    return groups(a, b) || sign * primary || sign * secondary || sign * compareId(a, b);
  };
}
