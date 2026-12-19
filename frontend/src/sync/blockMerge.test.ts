/**
 * @file blockMerge.test.ts
 * @description Tests for block-level merging and diffing of page documents: concurrent edits to different blocks and
 * table rows both survive, newer timestamps win on the same block, tombstones beat older edits.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { applyTableRowToContent, extractChangedBlocks, hasBlockChanges } from './blockDiff';
import { detectChangedBlocks, mergePageContent, type PageBlock } from './blockMerge';
import type { HLCTimestamp } from './crdt';

const hlc = (ts: number, node = 'a'): HLCTimestamp => ({ ts, counter: 0, node });

function paragraph(id: string, text: string, order = 0): PageBlock {
  return { id, type: 'Paragraph', meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: 'paragraph', children: [{ text }] }] };
}

function table(id: string, rows: Record<string, string>, props: unknown = {}): PageBlock {
  return {
    id,
    type: 'AdvancedTable',
    meta: { order: 0, depth: 0 },
    value: [{ id: 'table', type: 'table', props, children: Object.entries(rows).map(([rowId, text]) => ({ id: rowId, text })) }],
  };
}

const doc = (...blocks: PageBlock[]) => JSON.stringify(Object.fromEntries(blocks.map((b) => [b.id, b])));

describe('mergePageContent', () => {
  it('keeps edits to different blocks from both sides', () => {
    const local = doc(paragraph('a', 'local edit'), paragraph('b', 'old', 1));
    const remote = doc(paragraph('a', 'old'), paragraph('b', 'remote edit', 1));
    const result = mergePageContent(local, remote, { a: hlc(20), b: hlc(1) }, { a: hlc(5), b: hlc(10) }, {}, {});

    const merged = JSON.parse(result.mergedContent) as Record<string, PageBlock>;
    expect(JSON.stringify(merged.a?.value)).toContain('local edit');
    expect(JSON.stringify(merged.b?.value)).toContain('remote edit');
    expect(result.hadLocalChanges).toBe(true);
  });

  it('takes the newer timestamp for the same block', () => {
    const local = doc(paragraph('a', 'older local'));
    const remote = doc(paragraph('a', 'newer remote'));
    const result = mergePageContent(local, remote, { a: hlc(1) }, { a: hlc(2) }, {}, {});
    expect(result.mergedContent).toContain('newer remote');
    expect(result.hadLocalChanges).toBe(false);
  });

  it('adds blocks that exist on one side only', () => {
    const result = mergePageContent(doc(paragraph('a', 'one')), doc(paragraph('b', 'two', 1)), { a: hlc(1) }, { b: hlc(1) }, {}, {});
    expect(Object.keys(JSON.parse(result.mergedContent) as object)).toEqual(['a', 'b']);
  });

  it('lets a deletion newer than every edit win, and an edit newer than the deletion revive the block', () => {
    const local = doc(paragraph('a', 'x'));
    const deleted = mergePageContent(local, doc(), { a: hlc(1) }, {}, {}, { a: hlc(5) });
    expect(JSON.parse(deleted.mergedContent)).toEqual({});

    const revived = mergePageContent(local, doc(), { a: hlc(9) }, {}, {}, { a: hlc(5) });
    expect(Object.keys(JSON.parse(revived.mergedContent) as object)).toEqual(['a']);
    expect(revived.mergedDeletedBlocks.a).toBeUndefined();
  });

  it('orders blocks by meta.order and keeps document metadata by key', () => {
    const content = JSON.stringify({ b: paragraph('b', 'two', 2), a: paragraph('a', 'one', 1), __rowLayout: { rows: [] } });
    const result = mergePageContent(content, content, { a: hlc(1), b: hlc(1) }, { a: hlc(1), b: hlc(1) }, {}, {});
    expect(Object.keys(JSON.parse(result.mergedContent) as object)).toEqual(['a', 'b', '__rowLayout']);
  });

  it('merges AdvancedTable blocks row by row', () => {
    const local = doc(table('t', { r1: 'local row', r2: 'old' }));
    const remote = doc(table('t', { r1: 'old', r2: 'remote row' }));
    const result = mergePageContent(
      local,
      remote,
      { t: hlc(1), 't:row:r1': hlc(20), 't:row:r2': hlc(1) },
      { t: hlc(1), 't:row:r1': hlc(5), 't:row:r2': hlc(10) },
      {},
      {},
    );
    const merged = JSON.parse(result.mergedContent) as Record<string, PageBlock>;
    const rows = (merged.t?.value[0] as { children: Array<{ id: string; text: string }> }).children;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.text]))).toEqual({ r1: 'local row', r2: 'remote row' });
  });
});

describe('extractChangedBlocks', () => {
  it('finds added, modified and deleted blocks', () => {
    const before = doc(paragraph('a', 'one'), paragraph('b', 'two', 1), paragraph('c', 'three', 2));
    const after = doc(paragraph('a', 'one changed'), paragraph('b', 'two', 1), paragraph('d', 'four', 3));
    const changes = extractChangedBlocks(before, after);
    expect(Object.keys(changes.blocks).sort()).toEqual(['a', 'd']);
    expect(changes.deleted).toEqual(['c']);
    expect(hasBlockChanges(changes)).toBe(true);
  });

  it('reports a block that only moved as an order change', () => {
    const changes = extractChangedBlocks(doc(paragraph('a', 'one', 0)), doc(paragraph('a', 'one', 5)));
    expect(changes.blocks).toEqual({});
    expect(changes.orderOnlyChanges).toEqual({ a: 5 });
  });

  it('sends a block whose meta changed besides its order (an image aligned)', () => {
    const block = (align?: string) => ({ x: { id: 'x', type: 'Image', meta: { order: 0, depth: 0, ...(align ? { align } : {}) }, value: [{ type: 'image', id: 'e', children: [{ text: '' }] }] } });
    expect(Object.keys(extractChangedBlocks(JSON.stringify(block()), JSON.stringify(block('right'))).blocks)).toEqual(['x']);
    expect(Object.keys(extractChangedBlocks(JSON.stringify(block('left')), JSON.stringify(block('right'))).blocks)).toEqual(['x']);
    expect(hasBlockChanges(extractChangedBlocks(JSON.stringify(block('right')), JSON.stringify(block('right'))))).toBe(false);
  });

  it('is not fooled by a different key order', () => {
    const a = JSON.stringify({ x: { id: 'x', type: 'Paragraph', meta: { order: 0, depth: 0 }, value: [{ type: 'paragraph', id: 'e', children: [{ text: 'hi' }] }] } });
    const b = JSON.stringify({ x: { value: [{ id: 'e', children: [{ text: 'hi' }], type: 'paragraph' }], meta: { depth: 0, order: 0 }, type: 'Paragraph', id: 'x' } });
    expect(hasBlockChanges(extractChangedBlocks(a, b))).toBe(false);
  });

  it('sends an edited table row on its own', () => {
    const before = doc(table('t', { r1: 'one', r2: 'two' }));
    const after = doc(table('t', { r1: 'one changed', r2: 'two' }));
    const changes = extractChangedBlocks(before, after);
    expect(changes.blocks).toEqual({});
    expect(Object.keys(changes.tableRowChanges ?? {})).toEqual(['t:row:r1']);
    expect(changes.deletedTableRows).toBeUndefined();
  });

  it('sends the whole table when rows were added or removed, since a patch cannot carry their position', () => {
    const changes = extractChangedBlocks(doc(table('t', { r1: 'one', r2: 'two' })), doc(table('t', { r1: 'one', r3: 'three' })));
    expect(Object.keys(changes.blocks)).toEqual(['t']);
  });

  it('sends the whole table when its rows were reordered', () => {
    const changes = extractChangedBlocks(doc(table('t', { r1: 'one', r2: 'two' })), doc(table('t', { r2: 'two', r1: 'one' })));
    expect(Object.keys(changes.blocks)).toEqual(['t']);
  });
});

describe('detectChangedBlocks', () => {
  it('lists added, modified and deleted block ids', () => {
    const result = detectChangedBlocks(doc(paragraph('a', '1'), paragraph('b', '2')), doc(paragraph('a', 'changed'), paragraph('c', '3')));
    expect(result).toEqual({ added: ['c'], modified: ['a'], deleted: ['b'] });
  });
});

describe('applyTableRowToContent', () => {
  it('replaces a row, appends a new one and takes a missing table from the fallback', () => {
    const content: Record<string, unknown> = JSON.parse(doc(table('t', { r1: 'one' }))) as Record<string, unknown>;
    applyTableRowToContent(content, 't', 'r1', { id: 'r1', text: 'changed' });
    applyTableRowToContent(content, 't', 'r2', { id: 'r2', text: 'new' });
    const rows = ((content.t as PageBlock).value[0] as { children: Array<{ id: string; text: string }> }).children;
    expect(rows.map((r) => r.text)).toEqual(['changed', 'new']);

    const empty: Record<string, unknown> = {};
    applyTableRowToContent(empty, 't', 'r9', { id: 'r9', text: 'x' }, doc(table('t', { r1: 'one' })));
    expect(Object.keys(empty)).toEqual(['t']);
  });
});
