/**
 * @file aiHost.test.ts
 * @description The AI menu on the page: a selection across blocks is one part per rewritable block cut at its edges, code and
 * voids skipped; the caret's block on a phone; a rewrite keeps the marks of the words it keeps and is one undo step; a summary goes
 * below; nothing is changed when the text changed since it was asked.
 */
import { describe, expect, it } from 'vitest';
import { createEditor, Node, Transforms, type Descendant } from 'slate';
import { withHistory } from 'slate-history';
import { blockMapToSlate } from './adapter';
import { slateApplyRewrite, slateInsertSummary, slateRewriteTarget, slateStillAsAsked } from './aiHost';
import { isBlockElement } from './types';
import { withBlocks } from './withBlocks';

function editorOf(lines: Array<[string, string]>) {
  const doc = Object.fromEntries(
    lines.map(([type, text], order) => {
      const element = type === 'Code' ? 'code' : 'paragraph';
      return [`b${order}`, { id: `b${order}`, type, meta: { order, depth: 0 }, value: [{ id: `e${order}`, type: element, children: [{ text }], props: { nodeType: 'block' } }] }];
    }),
  );
  const editor = withBlocks(withHistory(createEditor()));
  editor.children = blockMapToSlate(doc).nodes;
  return editor;
}
const texts = (editor: ReturnType<typeof editorOf>) => editor.children.filter(isBlockElement).map((b) => Node.string(b));

describe('the AI host of the page', () => {
  it('cuts a selection across blocks into parts at its edges and skips code', () => {
    const editor = editorOf([['Paragraph', 'first line here'], ['Code', 'x = 1'], ['Paragraph', 'last words']]);
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 6 }, focus: { path: [2, 0, 0], offset: 4 } });
    const target = slateRewriteTarget(editor, false);
    expect(target?.parts.map((p) => [p.blockId, p.text])).toEqual([['b0', 'line here'], ['b2', 'last']]);
    expect(target?.skipped).toBe(1);
    expect(target?.lastBlockId).toBe('b2');
  });

  it('takes the caret block whole only when asked (a phone)', () => {
    const editor = editorOf([['Paragraph', 'just this']]);
    Transforms.select(editor, { path: [0, 0, 0], offset: 2 });
    expect(slateRewriteTarget(editor, false)).toBeNull();
    expect(slateRewriteTarget(editor, true)?.parts[0]?.text).toBe('just this');
  });

  it('puts a rewrite in as word edits that keep marks, in one undo step', async () => {
    const editor = editorOf([['Paragraph', ''], ['Paragraph', 'second']]);
    Transforms.removeNodes(editor, { at: [0, 0, 0] });
    Transforms.insertNodes(editor, [{ text: 'the ' }, { text: 'bold', bold: true }, { text: ' cat' }] as Descendant[], { at: [0, 0, 0] });
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 0 }, focus: { path: [1, 0, 0], offset: 6 } });
    // Slate ends a batch of operations after the tick (the history makes one step per batch).
    await Promise.resolve();
    const target = slateRewriteTarget(editor, false);
    if (!target) throw new Error('no target');
    expect(slateApplyRewrite(editor, target, ['the bold dog', 'third'])).toBe(true);
    expect(texts(editor)).toEqual(['the bold dog', 'third']);
    expect(editor.children[0]).toMatchObject({ children: [{ children: [{ text: 'the ' }, { text: 'bold', bold: true }, { text: ' dog' }] }] });
    editor.undo();
    expect(texts(editor)).toEqual(['the bold cat', 'second']);
  });

  it('adds a summary below and refuses both when the text changed since', () => {
    const editor = editorOf([['Paragraph', 'some words']]);
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 0 }, focus: { path: [0, 0, 0], offset: 10 } });
    const target = slateRewriteTarget(editor, false);
    if (!target) throw new Error('no target');
    expect(slateInsertSummary(editor, target, 'short')).toBe(true);
    expect(texts(editor)).toEqual(['some words', 'short']);
    Transforms.insertText(editor, '!', { at: { path: [0, 0, 0], offset: 10 } });
    expect(slateStillAsAsked(editor, target)).toBe(false);
    expect(slateApplyRewrite(editor, target, ['other'])).toBe(false);
  });
});
