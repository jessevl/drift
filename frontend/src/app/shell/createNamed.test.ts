/**
 * @file createNamed.test.ts
 * @description Tests creating an item from a typed name: the kinds offered for a picker's type filter, exact-name detection, and the folder each kind goes to.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { createNamedItem, hasExactName, namedTypesFor } from './createNamed';

describe('namedTypesFor', () => {
  it('offers every kind without a filter and only the accepted ones with one', () => {
    expect(namedTypesFor()).toEqual(['page', 'tasks', 'whiteboard']);
    expect(namedTypesFor(['page', 'folder'])).toEqual(['page']);
    expect(namedTypesFor(['file'])).toEqual([]);
  });
});

describe('hasExactName', () => {
  it('ignores case and surrounding space, and needs the whole name', () => {
    expect(hasExactName(['Budget', 'Notes'], ' budget ')).toBe(true);
    expect(hasExactName(['Budget plan'], 'budget')).toBe(false);
  });
});

describe('createNamedItem', () => {
  const createItem = vi.fn();
  beforeEach(() => {
    createItem.mockReset();
    createItem.mockImplementation((input: { type: 'page' }) => Promise.resolve(makeItem({ id: 'n', type: input.type })));
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'pg', type: 'folder', system: 'pages' }), makeItem({ id: 'wb', type: 'folder', system: 'whiteboards' }), makeItem({ id: 'tk', type: 'folder', system: 'tasks' })]);
    useItemsStore.setState({ createItem });
  });

  it('puts each kind in its system folder, trimmed, and gives a task list its starting document', async () => {
    await createNamedItem('page', ' Taxes ');
    expect(createItem).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'page', name: 'Taxes', parent: 'pg' }));
    await createNamedItem('whiteboard', 'Sketch');
    expect(createItem).toHaveBeenLastCalledWith(expect.objectContaining({ parent: 'wb' }));
    await createNamedItem('tasks', 'Chores');
    expect(createItem).toHaveBeenLastCalledWith(expect.objectContaining({ doc: { sections: [], viewSettings: {} } }));
  });

  it('uses the folder the caller names, including the root', async () => {
    await createNamedItem('page', 'Taxes', '');
    expect(createItem).toHaveBeenLastCalledWith(expect.objectContaining({ parent: '' }));
  });
});
