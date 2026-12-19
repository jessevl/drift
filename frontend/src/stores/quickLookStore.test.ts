/**
 * @file quickLookStore.test.ts
 * @description Tests Quick Look's state: opening on an item of a list, stepping within the ends, the close callback with the item shown last, and focus returning to the element that had it.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useQuickLookStore } from './quickLookStore';

const items = ['a', 'b', 'c'].map((id) => makeItem({ id, type: 'file', name: `${id}.png` }));

beforeEach(() => useQuickLookStore.getState().close());

describe('quickLookStore', () => {
  it('opens on the item asked for and ignores an item that is not in the list', () => {
    useQuickLookStore.getState().openFor(items, 'b');
    expect(useQuickLookStore.getState()).toMatchObject({ open: true, index: 1 });
    useQuickLookStore.getState().close();
    useQuickLookStore.getState().openFor(items, 'zzz');
    expect(useQuickLookStore.getState().open).toBe(false);
  });

  it('steps through folders as well as files', () => {
    const folder = makeItem({ id: 'd', type: 'folder', name: 'Drawings' });
    const mixed = [folder, ...items];
    useQuickLookStore.getState().openFor(mixed, 'b');
    expect(useQuickLookStore.getState().items.map((i) => i.id)).toEqual(['d', 'a', 'b', 'c']);
    expect(useQuickLookStore.getState().index).toBe(2);
    useQuickLookStore.getState().close();
    useQuickLookStore.getState().openFor(mixed, 'd');
    useQuickLookStore.getState().step(1);
    expect(useQuickLookStore.getState().index).toBe(1);
  });

  it('steps by delta and stops at both ends', () => {
    const ql = useQuickLookStore.getState();
    ql.openFor(items, 'a');
    ql.step(-1);
    expect(useQuickLookStore.getState().index).toBe(0);
    ql.step(1);
    ql.step(1);
    ql.step(1);
    expect(useQuickLookStore.getState().index).toBe(2);
    ql.goTo(0);
    expect(useQuickLookStore.getState().index).toBe(0);
  });

  it('tells the opener which item was shown last, and hands focus back', async () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    const onClose = vi.fn();
    useQuickLookStore.getState().openFor(items, 'a', { onClose });
    useQuickLookStore.getState().step(1);
    button.blur();
    useQuickLookStore.getState().close();
    await Promise.resolve();
    expect(onClose).toHaveBeenCalledWith('b');
    expect(document.activeElement).toBe(button);
    expect(useQuickLookStore.getState()).toMatchObject({ open: false, items: [], detail: null });
    button.remove();
  });
});
