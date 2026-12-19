/**
 * @file findMatches.ts
 * @description Where a search text occurs in a document's paragraphs, case-sensitive or not, as ranges the Word editor's edit batches take (`{ kind: 'range' }` targets), last first so replacing one never moves the next.
 * Used by: DocxFind.
 */

export interface ParagraphText {
  story: string;
  paraId: string;
  text: string;
}

export interface TextRange {
  kind: 'range';
  story: string;
  start: { paraId: string; offset: number };
  end: { paraId: string; offset: number };
  view: 'accepted';
}

/** Every non-overlapping occurrence of `query`, in document order. */
export function findMatches(paragraphs: readonly ParagraphText[], query: string, matchCase: boolean): TextRange[] {
  if (!query) return [];
  const needle = matchCase ? query : query.toLocaleLowerCase();
  const out: TextRange[] = [];
  for (const paragraph of paragraphs) {
    const hay = matchCase ? paragraph.text : paragraph.text.toLocaleLowerCase();
    let at = hay.indexOf(needle);
    while (at >= 0) {
      out.push({ kind: 'range', story: paragraph.story, start: { paraId: paragraph.paraId, offset: at }, end: { paraId: paragraph.paraId, offset: at + query.length }, view: 'accepted' });
      at = hay.indexOf(needle, at + query.length);
    }
  }
  return out;
}

/** The ranges to replace, last first: one (the current match, counted from 0) or all. */
export function rangesToReplace(matches: readonly TextRange[], current: number, all: boolean): TextRange[] {
  const chosen = all ? [...matches] : matches.slice(current, current + 1);
  return chosen.reverse();
}
