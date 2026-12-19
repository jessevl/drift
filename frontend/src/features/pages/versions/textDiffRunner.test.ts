/**
 * @file textDiffRunner.test.ts
 * @description Tests that the compare view's text diff is the exact one, and that the merge view gets it for the whole texts but diffs inner ranges itself.
 * Used by: Vitest.
 */
import { diff } from '@codemirror/merge';
import { describe, expect, it } from 'vitest';
import { mergeDiffConfig, runTextDiff, WORKER_ABOVE } from './textDiffRunner';

describe('runTextDiff', () => {
  it('matches CodeMirror\'s own diff for a small text', async () => {
    const a = 'one\ntwo\nthree\n';
    const b = 'one\n2\nthree\nfour\n';
    expect(await runTextDiff(a, b)).toEqual(diff(a, b).map((c) => [c.fromA, c.toA, c.fromB, c.toB]));
  });

  it('is complete on a page past the worker threshold (no worker here, so the main thread path)', async () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `block ${i} with some words in it`);
    const a = lines.join('\n');
    const b = lines.map((line, i) => (i % 500 === 0 ? `${line} edited` : line)).join('\n');
    expect(a.length + b.length).toBeGreaterThan(WORKER_ABOVE);
    const changes = await runTextDiff(a, b);
    expect(changes).toHaveLength(6);
    expect(changes).toEqual(diff(a, b).map((c) => [c.fromA, c.toA, c.fromB, c.toB]));
  });
});

describe('mergeDiffConfig', () => {
  it('returns the precomputed changes for the two whole texts and a fresh diff for anything else', () => {
    const config = mergeDiffConfig('ab', 'ac', [[1, 2, 1, 2]]);
    expect(config.override('ab', 'ac').map((c) => [c.fromA, c.toA, c.fromB, c.toB])).toEqual([[1, 2, 1, 2]]);
    expect(config.override('xy', 'xz').map((c) => [c.fromA, c.toA, c.fromB, c.toB])).toEqual([[1, 2, 1, 2]]);
    expect(config.override('abc', 'abd').map((c) => [c.fromA, c.toA, c.fromB, c.toB])).toEqual([[2, 3, 2, 3]]);
  });
});
