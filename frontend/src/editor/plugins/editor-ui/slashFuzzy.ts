/**
 * @file slashFuzzy.ts
 * @description The slash menu's matching (pure): a typed query is matched against a block's name and its aliases and ranked exact alias, prefix, word start, then subsequence ("tbl" finds Table). Also returns which letters of the name matched, for the coral highlight.
 *
 * Used by: SlashList, page-editor's slash menu.
 */

/** Lower is better. */
export const RANK = { exact: 0, prefix: 1, wordStart: 2, subsequence: 3 } as const;

export interface SlashMatch {
  rank: number;
  /** Indexes of the characters of the title that matched, or empty when only an alias matched. */
  positions: number[];
}

const norm = (text: string) => text.toLowerCase().trim();

/** The indexes where `needle` appears as a subsequence of `hay` (greedy, earliest letters), or null. */
function subsequence(hay: string, needle: string): number[] | null {
  const found: number[] = [];
  let from = 0;
  for (const char of needle) {
    const at = hay.indexOf(char, from);
    if (at < 0) return null;
    found.push(at);
    from = at + 1;
  }
  return found;
}

/** The rank of one text for a query, with the matched indexes in that text. */
function rankText(text: string, query: string): SlashMatch | null {
  if (text === query) return { rank: RANK.exact, positions: range(0, query.length) };
  if (text.startsWith(query)) return { rank: RANK.prefix, positions: range(0, query.length) };
  const word = text.search(new RegExp(`(?:^|[^a-z0-9])${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  if (word >= 0) {
    const at = text.indexOf(query, Math.max(0, word));
    return { rank: RANK.wordStart, positions: range(at, at + query.length) };
  }
  const spread = subsequence(text, query.replace(/\s+/g, ''));
  return spread ? { rank: RANK.subsequence, positions: spread } : null;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
}

/** How a block matches a query, or null when it does not. An empty query matches everything with no highlight. */
export function matchBlock(query: string, title: string, aliases: readonly string[]): SlashMatch | null {
  const q = norm(query);
  if (q === '') return { rank: RANK.exact, positions: [] };
  const name = norm(title);
  const byTitle = rankText(name, q);
  let best: SlashMatch | null = byTitle;
  for (const alias of aliases) {
    const a = rankText(norm(alias), q);
    if (!a) continue;
    // An exact alias outranks a prefix of the name; the highlight is always the name's own letters ("h2" lights the H and the 2 of Heading 2).
    const candidate: SlashMatch = { rank: a.rank, positions: byTitle?.positions ?? [] };
    if (!best || candidate.rank < best.rank) best = candidate;
  }
  return best;
}

/** The blocks that match a query, best first; blocks of equal rank keep their given order (recent first, then by group). */
export function rankBlocks<T extends { title: string; aliases?: readonly string[] }>(query: string, blocks: readonly T[]): Array<{ block: T; match: SlashMatch }> {
  const matched = blocks.flatMap((block, index) => {
    const match = matchBlock(query, block.title, block.aliases ?? []);
    return match ? [{ block, match, index }] : [];
  });
  matched.sort((a, b) => a.match.rank - b.match.rank || a.index - b.index);
  return matched.map(({ block, match }) => ({ block, match }));
}
