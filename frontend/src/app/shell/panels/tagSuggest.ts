/**
 * @file tagSuggest.ts
 * @description The decisions behind the Info panel's tag field: how often each tag is used and when it was last used, which tags match what is typed (substring, the match marked for bold), the recent tags offered before typing, and whether "Create" applies. Pure, so they are tested without a browser.
 * Used by: InfoTags.
 */
import type { Item } from '@/items/types';

export interface TagUse {
  tag: string;
  count: number;
  /** The newest `updated` of an item that carries the tag. */
  last: string;
}

/** Every tag the items carry, with its use count and last use. */
export function tagUsage(items: readonly Pick<Item, 'tags' | 'updated'>[]): TagUse[] {
  const uses = new Map<string, TagUse>();
  for (const item of items) {
    for (const tag of item.tags ?? []) {
      const known = uses.get(tag);
      if (known) {
        known.count += 1;
        if (item.updated > known.last) known.last = item.updated;
      } else {
        uses.set(tag, { tag, count: 1, last: item.updated });
      }
    }
  }
  return [...uses.values()];
}

export interface TagMatch extends TagUse {
  /** The text before, inside and after the match, so the match can be drawn in bold. */
  parts: [string, string, string];
}

/** Tags the item does not have yet whose name contains the query, the best first: prefix matches, then more used, then by name. */
export function matchTags(usage: readonly TagUse[], query: string, have: readonly string[], limit = 6): TagMatch[] {
  const needle = query.trim().toLowerCase();
  const taken = new Set(have.map((tag) => tag.toLowerCase()));
  const matches: TagMatch[] = [];
  for (const use of usage) {
    if (taken.has(use.tag.toLowerCase())) continue;
    const at = use.tag.toLowerCase().indexOf(needle);
    if (at < 0) continue;
    matches.push({ ...use, parts: [use.tag.slice(0, at), use.tag.slice(at, at + needle.length), use.tag.slice(at + needle.length)] });
  }
  const rank = (match: TagMatch) => (match.parts[0] === '' ? 0 : 1);
  return matches.sort((a, b) => rank(a) - rank(b) || b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, limit);
}

/** The tags used most recently that the item does not have, for the dashed chips before typing. */
export function recentTags(usage: readonly TagUse[], have: readonly string[], limit = 4): string[] {
  const taken = new Set(have.map((tag) => tag.toLowerCase()));
  return usage
    .filter((use) => !taken.has(use.tag.toLowerCase()))
    .sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : b.count - a.count || a.tag.localeCompare(b.tag)))
    .slice(0, limit)
    .map((use) => use.tag);
}

/** Whether "Create" is offered: something is typed and no tag, on the item or not, has exactly that name. */
export function canCreateTag(usage: readonly TagUse[], query: string, have: readonly string[]): boolean {
  const name = query.trim().toLowerCase();
  if (name === '') return false;
  return !usage.some((use) => use.tag.toLowerCase() === name) && !have.some((tag) => tag.toLowerCase() === name);
}
