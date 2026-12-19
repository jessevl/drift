/**
 * @file mentions.ts
 * @description `@` mentions in record comments and long text (pure). A comment stores a member mention as `@[Name](user:<id>)` and a page link as `@[Title](item:<id>)`; long text stores plain "@Name" so the grid, exports and search read it as written. Parsing into segments, the `@query` being typed at the caret, inserting a choice, and the members a long text mentions.
 * Mirrors backend/internal/bases/comments.go (MentionedUsers, PlainText) and rowlinks.go (NotifyCellMentions).
 * Used by: the record panel's comment thread and long-text editor.
 */

/** A piece of a comment: text, a member mention or a page link. */
export type MentionSegment = { kind: 'text'; text: string } | { kind: 'user'; id: string; name: string } | { kind: 'item'; id: string; name: string };

const TOKEN = /@\[([^\]\n]{1,200})\]\((user|item):([a-z0-9]{15})\)/g;

/** Splits a comment into text, mentions and page links. */
export function mentionSegments(body: string): MentionSegment[] {
  const out: MentionSegment[] = [];
  let last = 0;
  for (const match of body.matchAll(TOKEN)) {
    const at = match.index ?? 0;
    if (at > last) out.push({ kind: 'text', text: body.slice(last, at) });
    const [, name = '', kind, id = ''] = match;
    out.push(kind === 'user' ? { kind: 'user', id, name } : { kind: 'item', id, name });
    last = at + match[0].length;
  }
  if (last < body.length) out.push({ kind: 'text', text: body.slice(last) });
  return out;
}

/** The comment as it reads, with every token as "@Name". */
export function plainComment(body: string): string {
  return body.replace(TOKEN, (_all, name: string) => `@${name}`);
}

/** The token a choice inserts into a comment. Brackets and parentheses in a name would end the token early, so they are dropped. */
export function mentionToken(kind: 'user' | 'item', id: string, name: string): string {
  const clean = name.replace(/[[\]()\n]/g, '').trim() || 'someone';
  return `@[${clean}](${kind}:${id})`;
}

/** The `@query` being typed just before the caret: an "@" at the start or after a space, then up to 40 letters without a newline. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@[\]()]{0,40})$/.exec(before);
  if (!match) return null;
  const query = match[2] ?? '';
  return { start: caret - query.length - 1, query };
}

/** Replaces the `@query` that starts at `start` and ends at the caret with the inserted text and a space; returns the new text and caret. */
export function insertMention(text: string, start: number, caret: number, inserted: string): { text: string; caret: number } {
  const next = `${text.slice(0, start)}${inserted} ${text.slice(caret)}`;
  return { text: next, caret: start + inserted.length + 1 };
}

/** The members whose "@Name" the text holds (case ignored), longest names first so "@Ana Maria" is not read as "@Ana". */
export function mentionedMembers(text: string, names: Readonly<Record<string, string>>): string[] {
  let rest = text.toLowerCase();
  const out: string[] = [];
  for (const [id, name] of Object.entries(names).sort((a, b) => b[1].length - a[1].length)) {
    const mark = `@${name.trim().toLowerCase()}`;
    if (mark === '@' || !rest.includes(mark)) continue;
    out.push(id);
    rest = rest.split(mark).join(' '); // a longer name's mention is not also a shorter one's
  }
  return out;
}
