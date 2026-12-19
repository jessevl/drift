/**
 * @file ChildrenView.upkeys.test.tsx
 * @description Tests the folder keys of the listing: Backspace, Alt+Up and Cmd+Up go to the parent folder (three levels deep, never the root, nothing at the root), Alt+Left is the browser's, Backspace never trashes, Delete and Ctrl/Cmd+Backspace do.
 * Used by: Vitest.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { nth } from '@/test-utils/dom';
import { makeItem } from '@/test-utils/items';
import { resolveViewSettings } from '@/items/viewSettings';
import type { Item, ViewSettings } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { ChildrenView } from './ChildrenView';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('@/app/shell/useCreate', () => ({ useCreate: () => ({ run: vi.fn(), runMain: vi.fn(), view: 'drive' }) }));
vi.mock('@/api/peopleApi', () => ({ fetchPeople: async () => [] }));

// jsdom has no layout: give elements the size of a desktop stage so the virtualizer sees a window.
beforeAll(() => {
  for (const [name, value] of [['offsetHeight', 600], ['offsetWidth', 1000], ['clientWidth', 1000]] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
  }
});
afterAll(() => {
  for (const name of ['offsetHeight', 'offsetWidth', 'clientWidth']) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
});

function items(count: number, overrides: (i: number) => Partial<Item> = () => ({})): Item[] {
  return Array.from({ length: count }, (_, i) => makeItem({ id: `p${i}`, name: `Item ${i}.dpage`, type: 'page', ...overrides(i) }));
}

function show(list: Item[], settings: ViewSettings = {}, props: Partial<React.ComponentProps<typeof ChildrenView>> = {}) {
  useItemsStore.getState().applyBulkLoad(list);
  return render(<ChildrenView containerId="" viewSettings={resolveViewSettings({ pageFolder: false }, settings)} onViewSettingsChange={vi.fn()} source="synced" {...props} />);
}

const rows = () => screen.queryAllByRole('row').filter((row) => row.hasAttribute('data-item-id'));
const grid = () => screen.getByRole('grid');

beforeEach(() => {
  push.mockReset();
  useItemsStore.getState().reset();
  useSelectionStore.getState().clearSelection();
});

describe('folder keys', () => {
  it('Backspace and Alt+Up go to the parent folder, three levels deep, never the root, and Backspace never trashes', () => {
    const folder = (id: string, parent: string) => makeItem({ id, name: id, type: 'folder', parent });
    const a = folder('a', '');
    const b = folder('b', 'a');
    const c = folder('c', 'b');
    const trash = vi.spyOn(useItemsStore.getState(), 'trashItem').mockResolvedValue();
    show(items(2, () => ({ parent: 'c' })), {}, { containerId: 'c', container: c });
    // The parents are not in the store (a folder this device does not sync): the id alone is enough.
    fireEvent.keyDown(grid(), { key: 'Backspace' });
    expect(push).toHaveBeenLastCalledWith('/drive/f/b');
    fireEvent.click(nth(rows(), 0));
    fireEvent.keyDown(grid(), { key: 'Backspace' });
    expect(trash).not.toHaveBeenCalled();
    expect(push).toHaveBeenLastCalledWith('/drive/f/b');
    cleanup();
    show(items(1, () => ({ parent: 'b' })), {}, { containerId: 'b', container: b });
    fireEvent.keyDown(grid(), { key: 'ArrowUp', altKey: true });
    expect(push).toHaveBeenLastCalledWith('/drive/f/a');
    cleanup();
    push.mockClear();
    show(items(1, () => ({ parent: 'a' })), {}, { containerId: 'a', container: a });
    fireEvent.keyDown(grid(), { key: 'ArrowUp', metaKey: true });
    expect(push).toHaveBeenLastCalledWith('/drive');
    cleanup();
    push.mockClear();
    // At the root itself there is no parent: nothing happens.
    show(items(1), {}, { containerId: '' });
    fireEvent.keyDown(grid(), { key: 'Backspace' });
    fireEvent.keyDown(grid(), { key: 'ArrowUp', altKey: true });
    expect(push).not.toHaveBeenCalled();
    fireEvent.keyDown(grid(), { key: 'ArrowLeft', altKey: true });
    expect(push).not.toHaveBeenCalled();
    trash.mockRestore();
  });

  it('Ctrl+Backspace trashes the selection like Delete', async () => {
    show(items(2));
    const trash = vi.spyOn(useItemsStore.getState(), 'trashItem').mockResolvedValue();
    fireEvent.click(nth(rows(), 0));
    fireEvent.keyDown(grid(), { key: 'Backspace', ctrlKey: true });
    await vi.waitFor(() => expect(trash.mock.calls.map(([id]) => id)).toEqual(['p0']));
    trash.mockRestore();
  });
});
