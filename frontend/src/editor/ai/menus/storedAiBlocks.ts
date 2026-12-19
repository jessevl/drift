/**
 * @file storedAiBlocks.ts
 * @description The new blocks of the AI panel as the page stores them: paragraphs, bulleted items, to-dos and a table (AdvancedTable, header row on).
 * Used by: aiHost (the types), page-editor's aiBlocks (storedAiBlock).
 */
import { newId } from '@/page-editor/ids';

/** A block an AI result becomes. */
export type AiBlock = { kind: 'paragraph' | 'bulleted' | 'todo'; text: string } | { kind: 'table'; rows: string[][] };

/** Where new blocks go: in place of the target's text blocks, below its last block, or on a "/" line (which they replace). */
export type AiBlocksWhere = 'replace' | 'below' | { line: string };

type NewBlock = { type: string; value: unknown[] };

const KINDS = { paragraph: ['Paragraph', 'paragraph'], bulleted: ['BulletedList', 'bulleted-list'], todo: ['TodoList', 'todo-list'] } as const;

/** A block an AI result becomes, as the page stores it (its type and value). */
export function storedAiBlock(block: AiBlock): NewBlock {
  if (block.kind === 'table') {
    const width = Math.max(120, Math.round(720 / Math.max(1, block.rows[0]?.length ?? 1)));
    return {
      type: 'AdvancedTable',
      value: [
        {
          id: newId(),
          type: 'table',
          props: { headerRow: true, headerColumn: false },
          children: block.rows.map((row) => ({
            id: newId(),
            type: 'table-row',
            props: { backgroundColor: null },
            children: row.map((cell) => ({ id: newId(), type: 'table-data-cell', children: [{ text: cell }], props: { width, asHeader: false, backgroundColor: null } })),
          })),
        },
      ],
    };
  }
  const [type, element] = KINDS[block.kind];
  const props = block.kind === 'todo' ? { nodeType: 'block', checked: false } : { nodeType: 'block' };
  return { type, value: [{ id: newId(), type: element, children: [{ text: block.text.replace(/\s*\n+\s*/g, ' ').trim() }], props }] };
}
