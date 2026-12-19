/**
 * @file pendingText.test.ts
 * @description Text Slate holds back on Android: with no pending diffs the document is the editor's own; with some, a copy carries
 * them (in order, at their paths) while the editor and the nodes off the diffs' paths stay as they were.
 */
import { describe, expect, it } from 'vitest';
import { createEditor, type Descendant } from 'slate';
import { EDITOR_TO_PENDING_DIFFS } from 'slate-dom';
import { withReact } from 'slate-react';
import { hasPendingText, withPendingText } from './pendingText';

// Slate interop: the kernel's node shapes are not in Slate's CustomTypes (types.ts), so test nodes are cast.
const page = [
  { type: 'block', blockId: 'a', blockType: 'Paragraph', depth: 0, children: [{ type: 'paragraph', children: [{ text: 'one' }] }] },
  { type: 'block', blockId: 'b', blockType: 'Paragraph', depth: 0, children: [{ type: 'paragraph', children: [{ text: 'thr' }] }] },
] as unknown as Descendant[];

function editorWith(value: Descendant[]) {
  const editor = withReact(createEditor());
  editor.children = value;
  return editor;
}

describe('pendingText', () => {
  it('gives the editor its own document when nothing is pending', () => {
    const editor = editorWith(page);
    expect(hasPendingText(editor)).toBe(false);
    expect(withPendingText(editor)).toBe(editor.children);
  });

  it('applies the pending diffs to a copy, in order, and leaves the editor and the other blocks as they were', () => {
    const editor = editorWith(page);
    EDITOR_TO_PENDING_DIFFS.set(editor, [
      { id: 1, path: [1, 0, 0], diff: { start: 3, end: 3, text: 'e' } },
      { id: 2, path: [1, 0, 0], diff: { start: 4, end: 4, text: 'e' } },
    ]);
    expect(hasPendingText(editor)).toBe(true);
    const doc = withPendingText(editor);
    expect(JSON.stringify(doc[1])).toContain('"text":"three"');
    expect(doc[0]).toBe(editor.children[0]);
    expect(JSON.stringify(editor.children[1])).toContain('"text":"thr"');
  });

  it('ignores a diff whose path no longer reaches a text', () => {
    const editor = editorWith(page);
    EDITOR_TO_PENDING_DIFFS.set(editor, [{ id: 1, path: [5, 0, 0], diff: { start: 0, end: 0, text: 'x' } }]);
    expect(withPendingText(editor)).toEqual(editor.children);
  });
});
