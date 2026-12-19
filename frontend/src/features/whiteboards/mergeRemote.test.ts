/**
 * @file mergeRemote.test.ts
 * @description Tests the whiteboard merge: the higher version wins, the lower nonce breaks a tie, the element being edited keeps its local copy, one-sided elements survive and the result is in z-order.
 * Used by: vitest.
 */
import { describe, expect, it } from 'vitest';
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { mergeRemote, type EditingState } from './mergeRemote';

const NOT_EDITING: EditingState = { editingTextElement: null, resizingElement: null, newElement: null };

/** A minimal element; the cast says only the fields the merge reads are filled in. */
function el(id: string, version: number, extra: Record<string, unknown> = {}): OrderedExcalidrawElement {
  return { id, type: 'rectangle', version, versionNonce: 10, index: 'a0', isDeleted: false, ...extra } as unknown as OrderedExcalidrawElement;
}

const versionsOf = (list: readonly OrderedExcalidrawElement[]) => Object.fromEntries(list.map((e) => [e.id, e.version]));

describe('mergeRemote', () => {
  it('takes the higher version from either side', () => {
    const merged = mergeRemote([el('a', 3), el('b', 1)], [el('a', 2), el('b', 4)], NOT_EDITING);
    expect(versionsOf(merged)).toEqual({ a: 3, b: 4 });
  });

  it('breaks a version tie with the lower nonce', () => {
    const lowLocal = mergeRemote([el('a', 2, { versionNonce: 1 })], [el('a', 2, { versionNonce: 9 })], NOT_EDITING);
    expect(lowLocal[0]?.versionNonce).toBe(1);
    const lowRemote = mergeRemote([el('a', 2, { versionNonce: 9 })], [el('a', 2, { versionNonce: 1 })], NOT_EDITING);
    expect(lowRemote[0]?.versionNonce).toBe(1);
  });

  it('keeps the local object when both sides are identical', () => {
    const local = el('a', 2);
    expect(mergeRemote([local], [el('a', 2)], NOT_EDITING)[0]).toBe(local);
  });

  it('never replaces the element being edited, whatever its version', () => {
    const local = el('a', 1);
    // Only the id of the working element is read; the cast stands in for Excalidraw's full element types.
    const states = [{ ...NOT_EDITING, editingTextElement: { id: 'a' } }, { ...NOT_EDITING, resizingElement: { id: 'a' } }, { ...NOT_EDITING, newElement: { id: 'a' } }] as unknown as EditingState[];
    for (const editing of states) expect(mergeRemote([local], [el('a', 9)], editing)[0]).toBe(local);
  });

  it('keeps elements only one side has, tombstones included', () => {
    const merged = mergeRemote([el('local-only', 1, { index: 'a1' })], [el('remote-only', 1, { index: 'a2' }), el('gone', 5, { isDeleted: true, index: 'a3' })], NOT_EDITING);
    expect(merged.map((e) => e.id)).toEqual(['local-only', 'remote-only', 'gone']);
    expect(merged[2]?.isDeleted).toBe(true);
  });

  it('orders by index, then id', () => {
    const merged = mergeRemote([el('c', 1, { index: 'a2' }), el('b', 1, { index: 'a1' })], [el('a', 1, { index: 'a1' })], NOT_EDITING);
    expect(merged.map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('counts a repeated remote id once', () => {
    expect(mergeRemote([], [el('a', 1), el('a', 2)], NOT_EDITING)).toHaveLength(1);
  });
});
