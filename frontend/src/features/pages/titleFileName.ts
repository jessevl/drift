/**
 * @file titleFileName.ts
 * @description The file name a page takes from the text typed in its title: the base name with the page extension (a typed `.dpage` is not doubled), or null for an empty title.
 *
 * `freeTitle` makes the name free when a sibling already has it ("Version test (2)"), so a typed title is never replaced and never rejected.
 *
 * Used by: PageTitle.
 */
import { splitExtension, withExtension } from '@/items/registry';

export function titleToFileName(typed: string): string | null {
  const next = typed.trim();
  return next ? withExtension(splitExtension(next, 'page').base, 'page') : null;
}

/** The title with " (2)", " (3)"… added until no other item in the folder has that page name (ignoring case, `.dpage` and `.dpages` alike). */
export function freeTitle(typed: string, siblingNames: readonly string[]): string {
  const taken = new Set(siblingNames.map((name) => splitExtension(name, 'page').base.toLowerCase()));
  const base = typed.trim();
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
