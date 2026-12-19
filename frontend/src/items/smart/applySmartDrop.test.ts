/**
 * @file applySmartDrop.test.ts
 * @description What a drop on a smart folder writes: the first tag and the star, to the dropped items, and nothing twice.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DropAction } from '@/api/smartApi';
import { makeItem } from '@/test-utils/items';

const updateItem = vi.fn(async () => undefined);
const setStarred = vi.fn<(items: unknown, value: unknown) => Promise<boolean>>(async () => true);
vi.mock('@/items/actions/operations', () => ({ setStarred: (items: unknown, value: unknown) => setStarred(items, value) }));

const { applySmartDrop } = await import('./applySmartDrop');
const { useItemsStore } = await import('@/stores/itemsStore');

const page = makeItem({ id: 'p1', type: 'page', name: 'Plan.dpage', tags: ['home'] });

beforeEach(() => {
  vi.clearAllMocks();
  useItemsStore.setState({ byId: { p1: page }, updateItem } as never);
});

const action = (field: DropAction['field'], extra: Partial<DropAction> = {}): DropAction => ({ field, phrase: '', ...extra });

describe('applySmartDrop', () => {
  it('adds the tag to items without repeating one they have', async () => {
    const other = makeItem({ id: 'p2', type: 'page', name: 'Other.dpage', tags: ['tax'] });
    useItemsStore.setState({ byId: { p1: page, p2: other }, updateItem } as never);
    const { count: n } = await applySmartDrop([action('tag', { tag: 'tax' })], { items: [page, other] });
    expect(updateItem).toHaveBeenCalledTimes(1);
    expect(updateItem).toHaveBeenCalledWith('p1', { tags: ['home', 'tax'] });
    expect(n).toBe(1);
  });

  it('undoes what it wrote', async () => {
    const { undo } = await applySmartDrop([action('tag', { tag: 'tax' })], { items: [page] });
    updateItem.mockClear();
    await undo();
    expect(updateItem).toHaveBeenCalledWith('p1', { tags: ['home'] });
  });

  it('stars items', async () => {
    const { count: n } = await applySmartDrop([action('starred')], { items: [page] });
    expect(setStarred).toHaveBeenCalledWith([page], true);
    expect(n).toBe(1);
  });
});
