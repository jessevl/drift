/**
 * @file matchCount.ts
 * @description How a smart folder's match count reads: "6 matches", "1 match", "999+ matches" when the server capped the count, "no matches" and "counting…" before the first answer.
 * Used by: the editor, the saved view, the sidebar and the Drive rows.
 */

/** The count as a phrase; `total` is null until the server answered. */
export function countLabelOf(total: number | null, capped: boolean, loading = false): string {
  if (total === null) return loading ? 'counting…' : '—';
  if (capped) return '999+ matches';
  if (total === 0) return 'no matches';
  return total === 1 ? '1 match' : `${total} matches`;
}

