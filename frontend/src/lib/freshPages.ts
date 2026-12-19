/**
 * @file freshPages.ts
 * @description Remembers the pages made by "New page" in this visit and whether anything was done to them, so a page that was only opened and left can go away instead of piling up as "Untitled (n)". Memory only: after a reload the page stays.
 * Used by: useCreate (marks), useItemDocument (edits), features/pages/discardUntouched (asks).
 */

const fresh = new Map<string, string>();
const edited = new Set<string>();

/** A page was just made with this name. */
export function markFreshPage(id: string, name: string): void {
  fresh.set(id, name);
  edited.delete(id);
}

/** Something was typed into the page. */
export function markPageEdited(id: string): void {
  if (fresh.has(id)) edited.add(id);
}

/** The name a page made in this visit started with, or undefined for any other page. */
export function freshPageName(id: string): string | undefined {
  return fresh.get(id);
}

export function wasPageEdited(id: string): boolean {
  return edited.has(id);
}

/** Forgets a page (it was discarded, or is no longer new). */
export function forgetFreshPage(id: string): void {
  fresh.delete(id);
  edited.delete(id);
}
