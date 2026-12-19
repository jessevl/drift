/**
 * @file outline.ts
 * @description The outline of a page: its headings in document order (pure), and which heading is the current section for a scroll position (pure). No React, no DOM.
 *
 * Used by: the outline store (published by the editor), the outline rail beside a page.
 */

export interface OutlineEntry {
  /** The heading block's id; the editor marks its element with it. */
  blockId: string;
  level: 1 | 2 | 3;
  text: string;
}

interface OutlineBlock {
  id?: string;
  type?: string;
  meta?: { order?: number };
  value?: ReadonlyArray<unknown>;
}

const LEVELS: Readonly<Record<string, 1 | 2 | 3>> = { HeadingOne: 1, HeadingTwo: 2, HeadingThree: 3 };

/** The plain text of a block's first element (its children's text leaves, links and marks included). */
function textOf(node: unknown): string {
  if (typeof node !== 'object' || node === null) return '';
  const { text, children } = node as { text?: unknown; children?: unknown };
  if (typeof text === 'string') return text;
  return Array.isArray(children) ? children.map(textOf).join('') : '';
}

/** The headings of a block map, in order. Headings without text are left out. */
export function outlineOf(content: Readonly<Record<string, unknown>>): OutlineEntry[] {
  // Keys that are not blocks (the column layout) have no heading type and drop out here.
  const blocks = Object.values(content).filter((block): block is OutlineBlock => {
    const candidate = block as OutlineBlock | null | undefined;
    return typeof candidate === 'object' && candidate !== null && Boolean(candidate.id && candidate.type && candidate.type in LEVELS);
  });
  blocks.sort((a, b) => (a.meta?.order ?? 0) - (b.meta?.order ?? 0));
  const entries: OutlineEntry[] = [];
  for (const block of blocks) {
    const text = textOf(block.value?.[0]).trim();
    const level = block.type ? LEVELS[block.type] : undefined;
    if (text && level && block.id) entries.push({ blockId: block.id, level, text });
  }
  return entries;
}

/**
 * The index of the current section: the last heading whose top is at or above the reading line. Before the first heading it is the first one (-1 when there are none).
 * `tops` are the headings' distances from the top of the view, in document order.
 */
export function currentSection(tops: readonly number[], line: number): number {
  if (tops.length === 0) return -1;
  let current = 0;
  tops.forEach((top, index) => {
    if (top <= line) current = index;
  });
  return current;
}

/** Whether two outlines are the same, so a keystroke in body text does not notify the rail. */
export function sameOutline(a: readonly OutlineEntry[], b: readonly OutlineEntry[]): boolean {
  return a.length === b.length && a.every((entry, i) => entry.blockId === b[i]?.blockId && entry.level === b[i]?.level && entry.text === b[i]?.text);
}
