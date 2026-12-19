/**
 * @file useReorderDrop.test.ts
 * @description Tests the drop zones of a tree row: the top quarter reorders before, the bottom quarter after, the middle keeps the row's own drop.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react';
import type { DragEvent } from 'react';
import { describe, expect, it } from 'vitest';
import { useDragStore } from '@/stores/dragStore';
import type { Item } from '@/items/types';
import { useReorderDrop, zoneOf } from './useReorderDrop';

/** A drag event over a 32 px row at (0, 0); `y` is the pointer's height in it. */
function dragEvent(y: number): DragEvent {
  const row = { getBoundingClientRect: () => ({ left: 0, right: 200, top: 0, bottom: 32, height: 32 }) };
  return { currentTarget: row, clientX: 100, clientY: y, preventDefault: () => undefined, stopPropagation: () => undefined, dataTransfer: { dropEffect: 'none' } } as unknown as DragEvent;
}

describe('zoneOf', () => {
  it('reads the edges as reorder zones and the middle as move-into', () => {
    expect(zoneOf(2, 32)).toBe('before');
    expect(zoneOf(16, 32)).toBeNull();
    expect(zoneOf(30, 32)).toBe('after');
    expect(zoneOf(5, 0)).toBeNull();
  });
});

describe('useReorderDrop', () => {
  const reorder = { id: 'b', siblingIds: ['a', 'b'], onReorder: () => undefined, onMove: () => undefined };

  it("draws the line on the first dragenter, and keeps it when the pointer moves onto the row's label", () => {
    useDragStore.getState().start([{ id: 'a' } as Item]);
    const { result } = renderHook(() => useReorderDrop(reorder, null));
    act(() => result.current.handlers.onDragEnter(dragEvent(2)));
    expect(result.current.zone).toBe('before');
    // A dragleave on the row fires when the pointer enters its child, with the pointer still inside the row.
    act(() => result.current.handlers.onDragLeave(dragEvent(3.5)));
    expect(result.current.zone).toBe('before');
    // Leaving the row's box clears it.
    act(() => result.current.handlers.onDragLeave(dragEvent(-1)));
    expect(result.current.zone).toBeNull();
    useDragStore.getState().end();
  });
});
