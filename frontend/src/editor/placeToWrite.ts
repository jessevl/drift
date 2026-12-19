/**
 * @file placeToWrite.ts
 * @description Where the caret goes in a page that was opened to be written in ("Open today", the journal's arrows): the first empty line, else a new line after the last block, so typing lands without a click.
 * Used by: page-editor/usePageFocus.
 */

/** What the choice needs of a block. */
export interface WritableBlock {
  id: string;
  type: string;
  order: number;
  text: string;
}

/** Block kinds that are a line to write in when they are empty (a template's blank line, to-do or bullet). */
const WRITABLE_WHEN_EMPTY = new Set(['Paragraph', 'TodoList', 'BulletedList', 'NumberedList']);

/** Where the caret goes: into the first empty line that follows some text, else into a new paragraph after the last block, so the first words never glue onto the text the page already has. */
export type WritePlace = { id: string } | { after: string };

export function placeToWrite(blocks: readonly WritableBlock[]): WritePlace | null {
  const ordered = [...blocks].sort((a, b) => a.order - b.order);
  const last = ordered[ordered.length - 1];
  if (!last) return null;
  const empty = ordered.find((block, index) => index > 0 && WRITABLE_WHEN_EMPTY.has(block.type) && block.text === '');
  if (empty) return { id: empty.id };
  return last.text === '' ? { id: last.id } : { after: last.id };
}
