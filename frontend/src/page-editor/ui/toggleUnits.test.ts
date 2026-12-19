/**
 * @file toggleUnits.test.ts
 * @description A toggle moves with its body, on a headless editor: the body is the deeper blocks after it; a moved run takes the
 * bodies of its toggles along; a move by one place (the keys, the block menu) steps over a whole toggle and its body and never
 * lands inside one, keeps the ids and depths, and is one Undo step; a drag to a gap moves the whole unit.
 */
import { describe, expect, it } from 'vitest';
import { Editor, Node, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { createBlockEditor } from '../createBlockEditor';
import { isBlockElement, type BlockElement } from '../types';
import { moveRunBy, moveRunTo } from './blockOps';
import { bodyEnd, stepDown, stepUp, unitsOf, withBodies } from './toggleUnits';

const line = (blockId: string, depth = 0, blockType = 'Paragraph'): BlockElement => ({
  type: 'block',
  blockId,
  blockType,
  depth,
  // Slate interop: the content element in the kernel's shape.
  children: [{ id: `${blockId}-e`, type: blockType === 'Toggle' ? 'toggle' : 'paragraph', props: { nodeType: 'block' }, children: [{ text: blockId }] } as unknown as Node as never],
});
const toggle = (blockId: string, depth = 0) => line(blockId, depth, 'Toggle');

function page(...blocks: BlockElement[]) {
  const editor = createBlockEditor();
  editor.children = blocks;
  Transforms.select(editor, Editor.end(editor, [0]));
  return editor;
}

const ids = (editor: Editor) => editor.children.map((node) => (isBlockElement(node) ? `${node.blockId}:${node.depth}` : '?'));
const undo = (editor: Editor) => HistoryEditor.isHistoryEditor(editor) && HistoryEditor.undo(editor);

// p, T (t1, t2 nested in it; t2 deeper), q, U (u1), r
const sample = () => page(line('p'), toggle('T'), line('t1', 1), line('t2', 2), line('q'), toggle('U'), line('u1', 1), line('r'));

describe('toggle bodies', () => {
  it('end at the next block at the toggle\'s depth or shallower', () => {
    const editor = sample();
    expect(bodyEnd(editor, 1)).toBe(3);
    expect(bodyEnd(editor, 0)).toBe(0);
    expect(bodyEnd(editor, 5)).toBe(6);
    expect(withBodies(editor, { from: 1, to: 1 })).toEqual({ from: 1, to: 3 });
    expect(withBodies(editor, { from: 0, to: 1 })).toEqual({ from: 0, to: 3 });
    expect(unitsOf(editor, { from: 0, to: 3 })).toEqual([{ head: 0, body: [] }, { head: 1, body: [2, 3] }]);
  });

  it('a toggle in a toggle\'s body takes only its own body', () => {
    const editor = page(toggle('T'), toggle('I', 1), line('i1', 2), line('t1', 1));
    expect(withBodies(editor, { from: 1, to: 1 })).toEqual({ from: 1, to: 2 });
  });
});

describe('moving by one place', () => {
  it('a toggle moves down with its body past the next block, depths kept, one Undo', () => {
    const editor = sample();
    expect(moveRunBy(editor, { from: 1, to: 1 }, 1)).toBe(true);
    expect(ids(editor)).toEqual(['p:0', 'q:0', 'T:0', 't1:1', 't2:2', 'U:0', 'u1:1', 'r:0']);
    undo(editor);
    expect(ids(editor)).toEqual(['p:0', 'T:0', 't1:1', 't2:2', 'q:0', 'U:0', 'u1:1', 'r:0']);
  });

  it('steps over a whole toggle and its body, down and up, never landing inside it', () => {
    const editor = sample();
    expect(stepDown(editor, { from: 4, to: 4 })).toBe(7);
    moveRunBy(editor, { from: 4, to: 4 }, 1);
    expect(ids(editor)).toEqual(['p:0', 'T:0', 't1:1', 't2:2', 'U:0', 'u1:1', 'q:0', 'r:0']);
    expect(stepUp(editor, { from: 6, to: 6 })).toBe(4);
    moveRunBy(editor, { from: 6, to: 6 }, -1);
    moveRunBy(editor, { from: 4, to: 4 }, -1);
    expect(ids(editor)).toEqual(['p:0', 'q:0', 'T:0', 't1:1', 't2:2', 'U:0', 'u1:1', 'r:0']);
  });

  it('a toggle moves up past a whole toggle above it', () => {
    const editor = sample();
    moveRunBy(editor, { from: 5, to: 5 }, -1);
    expect(ids(editor)).toEqual(['p:0', 'T:0', 't1:1', 't2:2', 'U:0', 'u1:1', 'q:0', 'r:0']);
    moveRunBy(editor, { from: 4, to: 4 }, -1);
    expect(ids(editor)).toEqual(['p:0', 'U:0', 'u1:1', 'T:0', 't1:1', 't2:2', 'q:0', 'r:0']);
  });

  it('a line in a body moves within it, and up out of it past its toggle', () => {
    const editor = sample();
    moveRunBy(editor, { from: 2, to: 2 }, -1);
    expect(ids(editor)).toEqual(['p:0', 't1:1', 'T:0', 't2:2', 'q:0', 'U:0', 'u1:1', 'r:0']);
  });

  it('a run that ends in a toggle at the last block does not move down', () => {
    const editor = page(line('p'), toggle('T'), line('t1', 1));
    expect(moveRunBy(editor, { from: 1, to: 1 }, 1)).toBe(false);
  });
});

describe('moving to a gap', () => {
  it('moves the toggle with its body when the run is widened (as the drag does)', () => {
    const editor = sample();
    moveRunTo(editor, withBodies(editor, { from: 1, to: 1 }), 8);
    expect(ids(editor)).toEqual(['p:0', 'q:0', 'U:0', 'u1:1', 'r:0', 'T:0', 't1:1', 't2:2']);
  });
});
