/**
 * @file whiteboardMerge.test.ts
 * @description Tests for element-level whiteboard merging: the version and nonce rule, local app state, diffs for patches.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import {
  applyElementPatch,
  extractChangedElements,
  hasElementChanges,
  incomingElementWins,
  mergeWhiteboardDocs,
  parseWhiteboard,
} from './whiteboardMerge';

const element = (id: string, version: number, versionNonce = 1, extra: Record<string, unknown> = {}) => ({ id, type: 'rectangle', version, versionNonce, ...extra });
const board = (elements: object[], appState: object = {}) =>
  JSON.stringify({ elements: Object.fromEntries(elements.map((e) => [(e as { id: string }).id, e])), appState, files: {} });

describe('incomingElementWins', () => {
  it('prefers the higher version, then the lower nonce', () => {
    expect(incomingElementWins(element('a', 1), element('a', 2))).toBe(true);
    expect(incomingElementWins(element('a', 2), element('a', 1))).toBe(false);
    expect(incomingElementWins(element('a', 2, 9), element('a', 2, 3))).toBe(true);
    expect(incomingElementWins(element('a', 2, 3), element('a', 2, 9))).toBe(false);
    expect(incomingElementWins(element('a', 2, 3), element('a', 2, 3))).toBe(false);
  });
});

describe('mergeWhiteboardDocs', () => {
  it('keeps elements drawn on both sides and the newer version of a shared one', () => {
    const local = board([element('a', 3, 1, { x: 'local' }), element('b', 1)]);
    const remote = board([element('a', 2, 1, { x: 'remote' }), element('c', 1)]);
    const { merged, hadLocalChanges } = mergeWhiteboardDocs(local, remote, null);
    const elements = parseWhiteboard(merged).elements as Record<string, { x?: string }>;
    expect(Object.keys(elements).sort()).toEqual(['a', 'b', 'c']);
    expect(elements.a?.x).toBe('local');
    expect(hadLocalChanges).toBe(true);
  });

  it('gives the same result whichever side is local', () => {
    const one = board([element('a', 2, 5, { x: 1 }), element('b', 1)]);
    const two = board([element('a', 2, 3, { x: 2 }), element('c', 1)]);
    const ab = parseWhiteboard(mergeWhiteboardDocs(one, two, null).merged).elements;
    const ba = parseWhiteboard(mergeWhiteboardDocs(two, one, null).merged).elements;
    expect(ab).toEqual(ba);
  });

  it('reports no local changes when the server already has everything', () => {
    const doc = board([element('a', 2)]);
    expect(mergeWhiteboardDocs(doc, doc, doc).hadLocalChanges).toBe(false);
  });

  it('keeps a changed local app state and takes the server state when local did not change it', () => {
    const base = board([], { zoom: 1 });
    expect(parseWhiteboard(mergeWhiteboardDocs(board([], { zoom: 2 }), board([], { zoom: 3 }), base).merged).appState).toEqual({ zoom: 2 });
    expect(parseWhiteboard(mergeWhiteboardDocs(base, board([], { zoom: 3 }), base).merged).appState).toEqual({ zoom: 3 });
  });
});

describe('element patches', () => {
  it('extracts changed and new elements and a changed app state; a missing element is not a deletion', () => {
    const before = board([element('a', 1), element('b', 1)], { zoom: 1 });
    const after = board([element('a', 2), element('c', 1)], { zoom: 2 });
    const changes = extractChangedElements(before, after);
    expect(Object.keys(changes.elements).sort()).toEqual(['a', 'c']);
    expect(changes.deleted).toEqual([]);
    expect(changes.appState).toEqual({ zoom: 2 });
    expect(hasElementChanges(changes)).toBe(true);
    expect(hasElementChanges(extractChangedElements(before, before))).toBe(false);
  });

  it('applies a patch like the server does, with tombstones for deletions', () => {
    const result = applyElementPatch(board([element('a', 1), element('b', 1)]), { elements: { a: element('a', 2), c: element('c', 1) }, deleted: ['b'] });
    const elements = parseWhiteboard(result).elements as Record<string, { version: number; isDeleted?: boolean }>;
    expect(elements.a?.version).toBe(2);
    expect(elements.b?.isDeleted).toBe(true);
    expect(elements.c).toBeDefined();
  });
});

describe('images in element patches', () => {
  const withFiles = (files: object) => JSON.stringify({ elements: {}, appState: {}, files });
  const file = (id: string) => ({ id, mimeType: 'image/png', created: 1, asset: `asset:${'a'.repeat(64)}` });

  it('sends only the images the server board lacks, and counts them as a change', () => {
    const changes = extractChangedElements(withFiles({ f1: file('f1') }), withFiles({ f1: file('f1'), f2: file('f2') }));
    expect(Object.keys(changes.files ?? {})).toEqual(['f2']);
    expect(hasElementChanges(changes)).toBe(true);
    expect(extractChangedElements(withFiles({ f1: file('f1') }), withFiles({ f1: file('f1') })).files).toBeUndefined();
  });

  it('adds patched images to the tracked server board without replacing known ones', () => {
    const result = applyElementPatch(withFiles({ f1: file('f1') }), { files: { f1: { ...file('f1'), mimeType: 'image/jpeg' }, f2: file('f2') } });
    const files = parseWhiteboard(result).files as Record<string, { mimeType: string }>;
    expect(Object.keys(files).sort()).toEqual(['f1', 'f2']);
    expect(files.f1?.mimeType).toBe('image/png');
  });
});

