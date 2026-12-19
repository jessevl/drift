/**
 * @file scene.test.ts
 * @description Tests the whiteboard document: parsing, element order, the changed-element check that decides what a patch carries, and the thumbnail pacing for large boards.
 * Used by: vitest.
 */
import { describe, expect, it } from 'vitest';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { boardDocument, isEmptyBoard, orderedElements, parseBoard, sceneChanged, stampsOf } from './scene';
import { LARGE_DOC_BYTES, THUMBNAIL_IDLE_MS, thumbnailDelay } from './thumbnailPacing';

/** A minimal element; the cast says only the fields these functions read are filled in. */
function element(id: string, extra: Partial<Record<string, unknown>> = {}): ExcalidrawElement {
  return { id, type: 'rectangle', version: 1, versionNonce: 10, index: 'a0', isDeleted: false, ...extra } as unknown as ExcalidrawElement;
}

describe('parseBoard', () => {
  it('reads elements and files, skipping entries of the wrong shape', () => {
    const doc = JSON.stringify({
      elements: { a: element('a'), bad: { nope: true } },
      files: { f1: { id: 'f1', mimeType: 'image/png', created: 1, asset: 'asset:abc' }, f2: { id: 'f2' } },
    });
    const board = parseBoard(doc);
    expect(Object.keys(board.elements)).toEqual(['a']);
    expect(Object.keys(board.files)).toEqual(['f1']);
  });

  it('treats anything unreadable as an empty board', () => {
    for (const doc of [null, undefined, '', 'not json', '[]', '"x"']) {
      expect(parseBoard(doc)).toEqual({ elements: {}, files: {} });
    }
  });
});

describe('orderedElements', () => {
  it('sorts by fractional index, then by id', () => {
    const board = { elements: { c: element('c', { index: 'a1' }), b: element('b', { index: 'a0' }), a: element('a', { index: 'a0' }) } };
    expect(orderedElements(board).map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('boardDocument', () => {
  it('keys elements by id, keeps tombstones, and stores no view state', () => {
    const doc = boardDocument([element('a'), element('b', { isDeleted: true })], {});
    expect(Object.keys(doc.elements as object)).toEqual(['a', 'b']);
    expect(doc.appState).toEqual({});
  });
});

describe('sceneChanged', () => {
  const base = [element('a'), element('b')];

  it('is false for the scene the stamps were taken from', () => {
    expect(sceneChanged(stampsOf(base), base)).toBe(false);
  });

  it('sees a bumped version, a new nonce, a new element and a missing element', () => {
    const known = stampsOf(base);
    expect(sceneChanged(known, [element('a', { version: 2 }), element('b')])).toBe(true);
    expect(sceneChanged(known, [element('a', { versionNonce: 11 }), element('b')])).toBe(true);
    expect(sceneChanged(known, [...base, element('c')])).toBe(true);
    expect(sceneChanged(known, [element('a')])).toBe(true);
  });
});

describe('isEmptyBoard', () => {
  it('ignores deleted elements', () => {
    expect(isEmptyBoard({ elements: { a: element('a', { isDeleted: true }) } })).toBe(true);
    expect(isEmptyBoard({ elements: { a: element('a') } })).toBe(false);
  });
});

describe('thumbnailDelay', () => {
  it('waits for the idle period on a normal board', () => {
    expect(thumbnailDelay(1000, 0, 1_000_000)).toBe(THUMBNAIL_IDLE_MS);
  });

  it('renders a large board at most once a minute', () => {
    const now = 500_000;
    expect(thumbnailDelay(LARGE_DOC_BYTES + 1, now - 10_000, now)).toBe(50_000);
    expect(thumbnailDelay(LARGE_DOC_BYTES + 1, now - 120_000, now)).toBe(THUMBNAIL_IDLE_MS);
  });
});
