/**
 * @file excerpt.ts
 * @description The text a card shows under a page's name: the server's excerpt without the title. Pages written before the title was the file name begin with a heading that repeats it, and the excerpt (derived on save) still starts with those words.
 *
 * Used by: RecentPageCard.
 */
import { baseName } from '@/items/registry';
import type { Item } from '@/items/types';

export function excerptBody(page: Pick<Item, 'name' | 'type' | 'excerpt'>): string {
  const excerpt = page.excerpt.trim();
  const title = baseName(page).trim();
  if (title === '' || !excerpt.toLowerCase().startsWith(title.toLowerCase())) return excerpt;
  const rest = excerpt.slice(title.length);
  // Only a whole leading word group counts: "Budget" in "Budgeting for…" stays.
  return rest === '' || /^\s/.test(rest) ? rest.trim() : excerpt;
}
