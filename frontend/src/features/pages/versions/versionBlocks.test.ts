/**
 * @file versionBlocks.test.ts
 * @description Tests the block comparison: added, removed and changed blocks by id and content, order numbers and key order ignored, and the worker threshold.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { blockText, diffBlocks, firstChangedBlock, needsWorker, WORKER_THRESHOLD } from './versionBlocks';

const block = (id: string, text: string, order = 0, depth = 0) => ({
  id,
  type: 'Paragraph',
  meta: { order, depth },
  value: [{ id: `${id}-e`, type: 'paragraph', children: [{ text }], props: { nodeType: 'block' } }],
});

describe('diffBlocks', () => {
  it('sorts blocks into only-in-version, only-in-current and changed', () => {
    const version = { a: block('a', 'same'), b: block('b', 'old words'), gone: block('gone', 'removed later') };
    const current = { a: block('a', 'same'), b: block('b', 'new words'), fresh: block('fresh', 'added later') };
    expect(diffBlocks(version, current)).toEqual({ onlyInVersion: ['gone'], onlyInCurrent: ['fresh'], changed: ['b'] });
  });

  it('ignores order numbers, which shift when something is inserted above', () => {
    const version = { a: block('a', 'x', 0), b: block('b', 'y', 1) };
    const current = { a: block('a', 'x', 1), b: block('b', 'y', 2) };
    expect(diffBlocks(version, current)).toEqual({ onlyInVersion: [], onlyInCurrent: [], changed: [] });
  });

  it('notices a changed indent and ignores key order', () => {
    const reordered = { ...block('a', 'x'), value: block('a', 'x').value, type: 'Paragraph', meta: { depth: 0, order: 5 }, id: 'a' };
    expect(diffBlocks({ a: block('a', 'x') }, { a: reordered }).changed).toEqual([]);
    expect(diffBlocks({ a: block('a', 'x', 0, 0) }, { a: block('a', 'x', 0, 1) }).changed).toEqual(['a']);
  });

  it('skips the column layout entry and table row parts', () => {
    const version = { __layout__: { cols: 2 }, 't:row:1': { type: 'x' }, a: block('a', 'x') };
    expect(diffBlocks(version, { a: block('a', 'x') })).toEqual({ onlyInVersion: [], onlyInCurrent: [], changed: [] });
  });
});

describe('needsWorker', () => {
  it('sends only big pairs to the worker', () => {
    expect(needsWorker({ a: block('a', 'small') }, { a: block('a', 'small') })).toBe(false);
    const big = { a: block('a', 'x'.repeat(WORKER_THRESHOLD)) };
    expect(needsWorker(big, { a: block('a', 'y') })).toBe(true);
  });
});

describe('firstChangedBlock', () => {
  it('names the topmost block a version changed or added, with an excerpt', () => {
    const previous = { a: block('a', 'same', 0), b: block('b', 'old words', 1), c: block('c', 'tail', 2) };
    const version = { a: block('a', 'same', 0), b: block('b', 'new words', 1), c: block('c', 'tail', 2), z: block('z', 'added at the top', 0.5) };
    const diff = diffBlocks(previous, version);
    expect(firstChangedBlock(previous, version, diff)).toEqual({ id: 'z', excerpt: 'added at the top', removed: false });
    expect(firstChangedBlock(previous, { ...version, z: undefined }, diffBlocks(previous, { ...version, z: undefined }))?.id).toBe('b');
  });

  it('falls back to the first removed block, which the version no longer shows, and is null when nothing changed', () => {
    const previous = { a: block('a', 'same', 0), gone: block('gone', 'cut from the page', 1) };
    const version = { a: block('a', 'same', 0) };
    expect(firstChangedBlock(previous, version, diffBlocks(previous, version))).toEqual({ id: '', excerpt: 'cut from the page', removed: true });
    expect(firstChangedBlock(version, version, diffBlocks(version, version))).toBeNull();
  });

  it('reads the text of a block and cuts it to 60 characters in the excerpt', () => {
    expect(blockText(block('a', 'Hello   world'))).toBe('Hello world');
    const long = { a: block('a', 'x'.repeat(100)) };
    expect(firstChangedBlock({}, long, diffBlocks({}, long))?.excerpt).toHaveLength(60);
  });
});
