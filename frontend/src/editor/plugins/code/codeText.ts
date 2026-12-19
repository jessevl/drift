/**
 * @file codeText.ts
 * @description Pure text rules of the code block: Tab and Shift+Tab edits over the lines a selection touches, the indent a new line copies, the exit rule (Enter on two empty lines at the end), the ``` fence shortcut and the language a pasted `<pre>` names. Offsets are positions in the block's whole text.
 * Used by: page-editor's code block and HTML paste.
 */

/** One edit: remove `remove` characters at `at`, then insert `insert` there. */
export interface TextEdit {
  at: number;
  remove: number;
  insert: string;
}

/** What one Tab press adds. */
export const INDENT = '  ';

/** The start offset of every line the range `from..to` touches (a range that ends right after a line break does not touch the next line). */
function touchedLineStarts(text: string, lo: number, hi: number): number[] {
  const starts = [text.lastIndexOf('\n', lo - 1) + 1];
  for (let i = text.indexOf('\n', lo); i !== -1 && i + 1 < hi; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return starts;
}

/**
 * The edits for Tab (`outdent` false) or Shift+Tab. A caret with Tab inserts the indent where it is; a selection over
 * several lines indents each of them; Shift+Tab takes up to one indent of spaces (or one tab) off the start of each line.
 * Returned last edit first, so applying them in order keeps every offset valid.
 */
export function indentEdits(text: string, from: number, to: number, outdent: boolean): TextEdit[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  if (!outdent && lo === hi) return [{ at: lo, remove: 0, insert: INDENT }];
  const edits: TextEdit[] = [];
  for (const start of touchedLineStarts(text, lo, hi)) {
    if (!outdent) {
      const empty = text[start] === '\n' || start >= text.length;
      if (!empty) edits.push({ at: start, remove: 0, insert: INDENT });
      continue;
    }
    if (text[start] === '\t') edits.push({ at: start, remove: 1, insert: '' });
    else {
      let spaces = 0;
      while (spaces < INDENT.length && text[start + spaces] === ' ') spaces += 1;
      if (spaces > 0) edits.push({ at: start, remove: spaces, insert: '' });
    }
  }
  return edits.reverse();
}

/** The text Enter inserts at `at`: a line break and the spaces or tabs the current line starts with, up to the caret. */
export function newLineAt(text: string, at: number): string {
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  const indent = /^[ \t]*/.exec(text.slice(lineStart, at))?.[0] ?? '';
  return `\n${indent}`;
}

/** Whether Enter at `at` leaves the block: the caret is at the end, on an empty line that follows another empty line. */
export function leavesOnEnter(text: string, at: number): boolean {
  return at === text.length && text.endsWith('\n\n');
}

/** The language of a line that is only a fence ("```" or "```ts"), or null when the line is something else. */
export function fenceLanguage(line: string): string | null {
  const match = /^```([\w+#.-]*)$/.exec(line.trim());
  return match ? (match[1] ?? '') : null;
}

/** The language a copied `<pre>` names ("language-ts" or "lang-ts" on it or its `<code>`), if any. */
export function languageOf(el: HTMLElement): string {
  const named = [el, ...Array.from(el.querySelectorAll('code'))].map((node) => /\blang(?:uage)?-([\w+#.-]+)/.exec(node.className)?.[1]).find(Boolean);
  return named ?? '';
}
