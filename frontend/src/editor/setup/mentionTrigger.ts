/**
 * @file mentionTrigger.ts
 * @description The pure rules of the typed link picker: where an `@` or `[[` is being typed in the text before the caret, and what follows it, and when the list gives up. An `@` counts at the start of the text or after a space or an opening bracket or quote (so an e-mail address does not open it); its text may hold single spaces (a page called "Home network", as in Notion) and ends at two spaces in a row, a leading space or 60 characters. `[[` may hold spaces (a page name) until a `]` or 60 characters.
 * Used by: useMentionPicker.
 */

export interface MentionTrigger {
  /** Offset of the `@` or the first `[` in the block's text. */
  start: number;
  /** What was typed after it. */
  query: string;
  kind: 'at' | 'brackets';
}

const AT_BEFORE = /^[\s([{"'“‘]$/;
const QUERY_MAX = 60;

/** The link being typed at the end of `textBeforeCaret`, or null. */
export function findMentionTrigger(textBeforeCaret: string): MentionTrigger | null {
  let best: MentionTrigger | null = null;
  const at = textBeforeCaret.lastIndexOf('@');
  if (at >= 0) {
    const before = at > 0 ? textBeforeCaret.charAt(at - 1) : '';
    const query = textBeforeCaret.slice(at + 1);
    const words = query === '' || (!/^\s/.test(query) && !/\s\s/.test(query) && !/[\n\t]/.test(query) && query.length <= QUERY_MAX);
    if ((before === '' || AT_BEFORE.test(before)) && words) best = { start: at, query, kind: 'at' };
  }
  const open = textBeforeCaret.lastIndexOf('[[');
  if (open >= 0 && (best === null || open > best.start)) {
    const query = textBeforeCaret.slice(open + 2);
    if (!query.includes(']') && query.length <= QUERY_MAX) best = { start: open, query, kind: 'brackets' };
  }
  return best;
}

/**
 * Whether the list should close because nothing has matched for a whole word: `query` has no matches, and since `lastMatched` (the
 * last query that had any) a word has been finished with a space. "@Quotes f" keeps the list; "@Quotes for " was prose, not a link.
 */
export function givesUp(query: string, lastMatched: string): boolean {
  const tail = query.startsWith(lastMatched) ? query.slice(lastMatched.length) : query;
  return /\S\s/.test(tail);
}
