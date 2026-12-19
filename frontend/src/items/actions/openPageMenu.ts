/**
 * @file openPageMenu.ts
 * @description Reorders the item menu of a page that is already open (its docked bar's "..."): no Open and Download in the quick row (the page is open, and its export is Markdown), the page's own actions first (Add subpage, Export as Markdown, Icon and color, Cover, Versions, Move to, Make a copy) and the Drive file actions (Download, Open in new tab, Copy to, Compress, ...) under More.
 * Used by: ItemOverlays.
 */
import type { MenuEntry } from '../ui/MenuList';

/** The page's own actions, in the order they lead the menu. Entries a given page does not have are skipped. */
const PAGE_FIRST = ['add-subpage', 'export-markdown', 'color', 'cover', 'hide-subpages', 'versions', 'move-to', 'duplicate'];

/** Entries of the quick row that mean nothing on an open page. */
const DROPPED_QUICK = new Set(['open', 'download']);

export function forOpenPage(entries: readonly MenuEntry[]): MenuEntry[] {
  const downloadEntry = entries.find((entry) => entry.quick && entry.id === 'download') ?? null;
  const rest = entries.filter((entry) => !(entry.quick && DROPPED_QUICK.has(entry.id)) && entry.id !== 'open');
  const lead = PAGE_FIRST.map((id) => rest.find((entry) => entry.id === id)).filter((entry): entry is MenuEntry => entry !== undefined);
  const leadIds = new Set(lead.map((entry) => entry.id));
  const tail = rest.filter((entry) => !entry.quick && !leadIds.has(entry.id));
  const quick = rest.filter((entry) => entry.quick);
  // The Drive file actions go behind More.
  const withDownload = tail.map((entry) => (entry.id === 'more' && entry.submenu && downloadEntry ? { ...entry, submenu: [{ ...downloadEntry, quick: false }, ...entry.submenu] } : entry));
  const clear = (entry: MenuEntry, divider: boolean): MenuEntry => ({ ...entry, divider, heading: undefined });
  return [
    ...quick,
    ...lead.map((entry, index) => clear(entry, index === 0 && quick.length > 0)),
    ...withDownload.map((entry, index) => (index === 0 ? clear(entry, lead.length > 0 || quick.length > 0) : entry)),
  ];
}
