/**
 * @file aiBlocks.test.ts
 * @description The AI panel's ways in on the page, through its AI host: whole blocks (voids skipped and counted),
 * the text blocks above a "/" line, new blocks in their exact stored shape (paragraphs, bulleted items, to-dos, a
 * table), in place of the chosen blocks, below them or on the "/" line, each one undo step, refused when the text changed; emptying a
 * "/" line, and the block menu's target (the selected blocks when the handle's block is one of them).
 */
import { describe, expect, it } from 'vitest';
import { Node, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { blockMapToSlate, isStoredBlock, slateToBlockMap } from './adapter';
import { aiBlockNodes } from './aiBlocks';
import { slateAiHost } from './aiHost';
import { createBlockEditor } from './createBlockEditor';
import { isBlockElement } from './types';
import { withBlockRange } from './ui/aiBlockRange';
import { blockSelectionOf } from './ui/blockSelection';

function pageOf(lines: Array<[string, string]>) {
  const doc = Object.fromEntries(
    lines.map(([type, text], order) => {
      const element = ({ Code: 'code', Divider: 'divider', HeadingTwo: 'heading-two' } as Record<string, string>)[type] ?? 'paragraph';
      return [`b${order}`, { id: `b${order}`, type, meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: type === 'Divider' ? 'void' : 'block' } }] }];
    }),
  );
  const editor = createBlockEditor();
  editor.children = blockMapToSlate(doc).nodes;
  const host = withBlockRange(slateAiHost(editor, () => false), editor);
  return { editor, host };
}
const texts = (editor: ReturnType<typeof createBlockEditor>) => editor.children.filter(isBlockElement).map((b) => Node.string(b));
const types = (editor: ReturnType<typeof createBlockEditor>) => editor.children.filter(isBlockElement).map((b) => b.blockType);
// Slate ends a batch of operations after the tick (the history makes one step per batch).
const tick = () => Promise.resolve();

describe('the AI panel on the page', () => {
  it('takes chosen blocks whole, skipping and counting what is not text', () => {
    const { host } = pageOf([['Paragraph', 'one'], ['Divider', ''], ['Paragraph', 'three'], ['Paragraph', 'four']]);
    const target = host.blocksTarget?.(['b2', 'b0', 'b1']);
    expect(target?.parts.map((p) => [p.blockId, p.text])).toEqual([['b0', 'one'], ['b2', 'three']]);
    expect(target?.skipped).toBe(1);
    expect(target?.lastBlockId).toBe('b2');
    expect(host.blocksTarget?.(['b1'])).toBeNull();
  });

  it('reads the text blocks above a "/" line, and lands on the line', () => {
    const { host } = pageOf([['HeadingTwo', 'Title'], ['Code', 'x = 1'], ['Paragraph', 'body'], ['Paragraph', ''], ['Paragraph', 'below']]);
    const target = host.aboveTarget?.('b3');
    expect(target?.parts.map((p) => p.text)).toEqual(['Title', 'body']);
    expect(target?.lastBlockId).toBe('b3');
    expect(host.aboveTarget?.('b0')).toBeNull();
  });

  it('the block menu works on its block, or on the selected blocks it is one of', () => {
    const { editor, host } = pageOf([['Paragraph', 'one'], ['Paragraph', 'two'], ['Paragraph', 'three']]);
    expect(host.handleTarget?.('b1')?.parts.map((p) => p.blockId)).toEqual(['b1']);
    blockSelectionOf(editor).select('b0', 'b1');
    expect(host.handleTarget?.('b1')?.parts.map((p) => p.blockId)).toEqual(['b0', 'b1']);
    expect(host.handleTarget?.('b2')?.parts.map((p) => p.blockId)).toEqual(['b2']);
    // The block selection comes first for the menu's other openers too.
    expect(host.target(false)?.parts.map((p) => p.blockId)).toEqual(['b0', 'b1']);
  });

  it('writes new blocks as Drift stores them', () => {
    const nodes = aiBlockNodes([
      { kind: 'paragraph', text: 'A dek.' },
      { kind: 'bulleted', text: 'A point' },
      { kind: 'todo', text: 'A task' },
      { kind: 'table', rows: [['Oven', 'Price'], ['Bosch', '899']] },
    ]);
    const stored = Object.values(slateToBlockMap(nodes)).filter(isStoredBlock);
    expect(stored.map((b) => b.type)).toEqual(['Paragraph', 'BulletedList', 'TodoList', 'AdvancedTable']);
    expect(stored[1]?.value).toMatchObject([{ type: 'bulleted-list', children: [{ text: 'A point' }] }]);
    expect(stored[2]?.value).toMatchObject([{ type: 'todo-list', children: [{ text: 'A task' }], props: { checked: false } }]);
    expect(stored[3]?.value).toMatchObject([
      { type: 'table', props: { headerRow: true, headerColumn: false }, children: [{ type: 'table-row', children: [{ type: 'table-data-cell', children: [{ text: 'Oven' }] }, { children: [{ text: 'Price' }] }] }, { type: 'table-row' }] },
    ]);
  });

  it('turns the chosen blocks into a list in their place, in one undo step', async () => {
    const { editor, host } = pageOf([['Paragraph', 'intro'], ['Paragraph', 'one'], ['Divider', ''], ['Paragraph', 'two'], ['Paragraph', 'end']]);
    await tick();
    const target = host.blocksTarget?.(['b1', 'b2', 'b3']);
    if (!target) throw new Error('no target');
    expect(host.insertBlocks?.(target, [{ kind: 'bulleted', text: 'One' }, { kind: 'bulleted', text: 'Two' }], 'replace')).toBe(true);
    // The divider is not text: it stays, and the list takes the text blocks' place.
    expect(types(editor)).toEqual(['Paragraph', 'BulletedList', 'BulletedList', 'Divider', 'Paragraph']);
    expect(texts(editor)).toEqual(['intro', 'One', 'Two', '', 'end']);
    if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.undo(editor);
    expect(texts(editor)).toEqual(['intro', 'one', '', 'two', 'end']);
  });

  it('adds below the chosen blocks, and on a "/" line it replaces an empty line or goes under one with text', async () => {
    const { editor, host } = pageOf([['Paragraph', 'body'], ['Paragraph', ''], ['Paragraph', 'kept '], ['Paragraph', 'end']]);
    await tick();
    const body = host.blocksTarget?.(['b0']);
    if (!body) throw new Error('no target');
    expect(host.insertBlocks?.(body, [{ kind: 'paragraph', text: 'Summary' }], 'below')).toBe(true);
    expect(texts(editor)).toEqual(['body', 'Summary', '', 'kept ', 'end']);
    await tick();
    const above = host.aboveTarget?.('b1');
    if (!above) throw new Error('no target');
    expect(host.insertBlocks?.(above, [{ kind: 'paragraph', text: 'Next.' }], { line: 'b1' })).toBe(true);
    expect(texts(editor)).toEqual(['body', 'Summary', 'Next.', 'kept ', 'end']);
    expect(host.insertBlocks?.(above, [{ kind: 'paragraph', text: 'More.' }], { line: 'b2' })).toBe(true);
    expect(texts(editor)).toEqual(['body', 'Summary', 'Next.', 'kept ', 'More.', 'end']);
  });

  it('refuses new blocks when the chosen text changed', () => {
    const { editor, host } = pageOf([['Paragraph', 'one'], ['Paragraph', 'two']]);
    const target = host.blocksTarget?.(['b0']);
    if (!target) throw new Error('no target');
    Transforms.insertText(editor, '!', { at: { path: [0, 0, 0], offset: 3 } });
    expect(host.insertBlocks?.(target, [{ kind: 'paragraph', text: 'x' }], 'below')).toBe(false);
    expect(texts(editor)).toEqual(['one!', 'two']);
  });

  it('empties a "/" line of its "/" and query, and leaves the text before it', () => {
    const { editor, host } = pageOf([['Paragraph', 'Hello /wri'], ['Paragraph', '/'], ['Paragraph', 'a/b']]);
    host.emptyLine?.('b0');
    host.emptyLine?.('b1');
    host.emptyLine?.('b2');
    expect(texts(editor)).toEqual(['Hello ', '', 'a/b']);
  });
});
