/**
 * @file pageDoc.test.ts
 * @description Opening a stored page document in the page: empty, damaged, a leading title repeating the name taken out
 * (not when it sits in a column) and other keys kept (the column layout among them); damaged content refused
 * (parseContent), a block stored without an order shown last, and only the column layout written back besides
 * the blocks.
 */
import { describe, expect, it } from 'vitest';
import { parseContent } from '@/editor/setup/content';
import { readPageDoc, savedSidecar } from './pageDoc';

const block = (id: string, type: string, element: string, order: number, text: string) => ({ id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: element, children: [{ text }], props: { nodeType: 'block' } }] });
const layout = { blocks: { h: { groupId: 'g', columnIndex: 0, orderInColumn: 0 } }, groups: { g: { columnCount: 2, columnWidths: [0.5, 0.5] } } };

describe('readPageDoc', () => {
  it('opens an empty page as an empty document and refuses damaged content', () => {
    expect(readPageDoc(null, 'x')).toEqual({ doc: {}, absorbed: false, stored: {} });
    expect(() => readPageDoc('{not json', 'x')).toThrow(/not valid JSON/);
    expect(() => readPageDoc('[1]', 'x')).toThrow(/invalid/);
  });

  it('takes out a leading heading that repeats the name, renumbering the rest, and keeps other keys', () => {
    const doc = { h: block('h', 'HeadingOne', 'heading-one', 0, 'Trip notes'), p: block('p', 'Paragraph', 'paragraph', 1, 'body'), 'tbl:meta': { columns: 1 } };
    const read = readPageDoc(JSON.stringify(doc), 'Trip  notes');
    expect(read.absorbed).toBe(true);
    expect(read.doc).toEqual({ p: { ...doc.p, meta: { order: 0, depth: 0 } }, 'tbl:meta': { columns: 1 } });
  });

  it('keeps a heading that differs from the name, or sits in a column', () => {
    const doc = { h: block('h', 'HeadingOne', 'heading-one', 0, 'Trip notes'), p: block('p', 'Paragraph', 'paragraph', 1, 'body') };
    expect(readPageDoc(JSON.stringify(doc), 'Other').absorbed).toBe(false);
    const inColumn = { ...doc, __rowLayout: layout };
    const read = readPageDoc(JSON.stringify(inColumn), 'Trip notes');
    expect(read).toEqual({ doc: inColumn, absorbed: false, stored: inColumn });
  });

  it('refuses damaged content with a message, and skips leftovers that hold no block', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['not an object', { a: 'text' }],
      ['null', { a: null }],
      ['no elements', { a: { id: 'a', type: 'Paragraph', meta: { order: 0 }, value: [] } }],
      ['value not a list', { a: { id: 'a', type: 'Paragraph', meta: { order: 0 }, value: {} } }],
      ['element without children', { a: { id: 'a', type: 'Paragraph', meta: { order: 0 }, value: [{ id: 'e', type: 'paragraph' }] } }],
    ];
    for (const [, doc] of cases) {
      const text = JSON.stringify(doc);
      let expected = '';
      try {
        parseContent(text);
      } catch (error) {
        expected = (error as Error).message;
      }
      expect(expected).not.toBe('');
      expect(() => readPageDoc(text, 'x')).toThrow(expected);
    }
    // Skipped by both: a typeless leftover, table row keys and the column layout, whatever they hold.
    const fine = { p: block('p', 'Paragraph', 'paragraph', 0, 'x'), junk: { id: 'junk' }, 'tbl:row:r1': 5, __rowLayout: 'odd' };
    expect(() => parseContent(JSON.stringify(fine))).not.toThrow();
    expect(readPageDoc(JSON.stringify(fine), 'x').doc).toEqual(fine);
  });

  it('shows a block stored without an order after the others instead of hiding it', () => {
    const lost = { id: 'n', type: 'Paragraph', value: [{ id: 'n-e', type: 'paragraph', children: [{ text: 'no order' }] }] };
    const doc = { a: block('a', 'Paragraph', 'paragraph', 4, 'a'), n: lost, m: { ...lost, id: 'm', meta: { depth: 1 } } };
    const read = readPageDoc(JSON.stringify(doc), 'x');
    expect(read.doc.n).toEqual({ ...lost, meta: { depth: 0, order: 5 } });
    expect(read.doc.m).toEqual({ ...lost, id: 'm', meta: { depth: 1, order: 6 } });
    expect(read.stored).toEqual(doc);
  });
});

describe('savedSidecar', () => {
  it('writes back the column layout when it holds a block, and nothing else', () => {
    expect(savedSidecar({ __rowLayout: layout, 'tbl:row:r1': { cells: [] }, 'tbl:meta': {}, junk: { id: 'junk' } })).toEqual({ __rowLayout: layout });
    expect(savedSidecar({ __rowLayout: { blocks: {}, groups: {} } })).toEqual({});
    expect(savedSidecar({})).toEqual({});
  });
});
