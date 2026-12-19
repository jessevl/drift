/**
 * @file cursorState.test.ts
 * @description Tests the cursor wire format (defensive reading) and the DOM conversions: an offset counted across the text nodes of a block, back and forth, and the selection of the browser mapped to a cursor.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { need } from '@/test-utils/need';
import { afterEach, describe, expect, it } from 'vitest';
import { cursorOfSelection, offsetInBlock, parseCursor, positionInBlock } from './cursorState';

function area(): { root: HTMLElement; block: HTMLElement } {
  document.body.innerHTML = '<div id="root"><div data-yoopta-block-id="blk"><p>Running <b>total</b> for</p></div><div data-yoopta-block-id="two"><p>Second</p></div></div>';
  return { root: need(document.getElementById('root')), block: need(document.querySelector<HTMLElement>('[data-yoopta-block-id="blk"]')) };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('parseCursor', () => {
  it('reads a well-formed state', () => {
    expect(parseCursor({ b: 'blk', a: 3, h: 5 })).toEqual({ b: 'blk', a: 3, h: 5 });
  });

  it('refuses anything else', () => {
    for (const bad of [null, 'x', 4, {}, { b: '', a: 1, h: 1 }, { b: 'x', a: -1, h: 1 }, { b: 'x', a: 1.5, h: 1 }, { b: 'x', a: '1', h: 1 }]) expect(parseCursor(bad)).toBeNull();
  });
});

describe('offsets', () => {
  it('counts characters across the text nodes of a block, and maps back', () => {
    const { block } = area();
    const total = need(need(block.querySelector('b')).firstChild);
    expect(offsetInBlock(block, total, 2)).toBe('Running '.length + 2);
    const position = positionInBlock(block, 'Running to'.length);
    expect(position.node).toBe(total);
    expect(position.offset).toBe(2);
  });

  it('clamps an offset past the end to the end of the text', () => {
    const { block } = area();
    const end = positionInBlock(block, 999);
    expect(end.offset).toBe((end.node as Text).length);
  });

  it('puts an empty block at its start', () => {
    document.body.innerHTML = '<div data-yoopta-block-id="e"></div>';
    const block = need(document.querySelector('[data-yoopta-block-id="e"]'));
    expect(positionInBlock(block, 4)).toEqual({ node: block, offset: 0 });
  });
});

describe('cursorOfSelection', () => {
  it('reports the block and offsets of a selection inside one block', () => {
    const { root, block } = area();
    const text = need(need(block.querySelector('p')).firstChild);
    const selection = need(window.getSelection());
    selection.setBaseAndExtent(text, 1, text, 4);
    expect(cursorOfSelection(root, selection)).toEqual({ b: 'blk', a: 1, h: 4 });
  });

  it('shows a selection across blocks as a caret at its head', () => {
    const { root, block } = area();
    const first = need(need(block.querySelector('p')).firstChild);
    const second = need(need(document.querySelector('[data-yoopta-block-id="two"] p')).firstChild);
    const selection = need(window.getSelection());
    selection.setBaseAndExtent(first, 2, second, 3);
    expect(cursorOfSelection(root, selection)).toEqual({ b: 'two', a: 3, h: 3 });
  });

  it('is null outside the editor', () => {
    const { root } = area();
    const outside = document.createElement('p');
    outside.textContent = 'outside';
    document.body.append(outside);
    need(window.getSelection()).setBaseAndExtent(need(outside.firstChild), 0, need(outside.firstChild), 2);
    expect(cursorOfSelection(root, window.getSelection())).toBeNull();
  });
});
