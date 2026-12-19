/**
 * @file jsonView.ts
 * @description Display helpers for JSON files in the viewer: pretty-printing a minified single line, and finding the nested blocks to fold by default in long files. Display only; the file is never changed.
 * Used by: TextViewer.
 */

/** A single line over this many characters is shown pretty-printed. */
export const MINIFIED_LINE_CHARS = 200;
/** Above this many lines, blocks at nesting level 3 and deeper start folded. */
export const FOLD_ABOVE_LINES = 5000;

/** The pretty-printed text of a minified JSON document, or null when the text is not one long line of valid JSON. */
export function prettyIfMinified(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length <= MINIFIED_LINE_CHARS || trimmed.includes('\n')) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return null;
  }
}

/**
 * The ranges (inside the brackets) of the blocks nested three levels deep that span several lines. Folding these hides
 * everything deeper too. Strings are skipped so brackets inside them do not count; invalid JSON simply yields what was found.
 */
export function deepFoldRanges(text: string, level = 3): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = [];
  const open: Array<{ at: number; line: number }> = [];
  let line = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 34) {
      // A string: skip to its closing quote.
      for (i++; i < text.length && text.charCodeAt(i) !== 34; i++) if (text.charCodeAt(i) === 92) i++;
    } else if (ch === 10) {
      line++;
    } else if (ch === 123 || ch === 91) {
      open.push({ at: i, line });
    } else if (ch === 125 || ch === 93) {
      const start = open.pop();
      if (start && open.length + 1 === level && start.line !== line) ranges.push({ from: start.at + 1, to: i });
    }
  }
  return ranges.sort((a, b) => a.from - b.from);
}
