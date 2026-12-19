/**
 * @file excerptLines.ts
 * @description The lines of a page's stored excerpt for the palette's mini page: split at the block separators, without an opening that repeats the page's name.
 * Used by: MiniPage.
 */

const MAX_LINES = 5;

/** The excerpt as lines, without a first line that is the page's own name. */
export function excerptLines(excerpt: string, name: string): string[] {
  const bare = (text: string) => text.replace(/\.[a-z]+$/i, '').trim().toLowerCase();
  const lines = excerpt
    .split(' / ')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const title = bare(name);
  const first = lines[0];
  if (first !== undefined && title !== '') {
    if (bare(first) === title) lines.shift();
    // Blocks may be joined by a plain space: a first line that opens with the title loses that opening.
    else if (first.toLowerCase().startsWith(`${title} `)) lines[0] = first.slice(title.length).trim();
  }
  return lines.slice(0, MAX_LINES);
}

