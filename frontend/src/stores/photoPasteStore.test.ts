/**
 * @file photoPasteStore.test.ts
 * @description The paste queue: photos are done one after another, failures are counted and named, and a paste started while one runs joins the queue.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRecipe } from '@/items/edit/photo/engine/recipe';
import { setPasteRunner, usePhotoPasteStore } from './photoPasteStore';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('photoPasteStore', () => {
  beforeEach(() => usePhotoPasteStore.setState({ queue: [], total: 0, done: 0, failed: [], running: false }));

  it('pastes one photo at a time and counts failures', async () => {
    const order: string[] = [];
    setPasteRunner(async (id) => {
      order.push(id);
      if (id === 'b') throw new Error('nope');
    });
    usePhotoPasteStore.getState().start(
      [
        { id: 'a', name: 'A.jpg' },
        { id: 'b', name: 'B.jpg' },
        { id: 'c', name: 'C.jpg' },
      ],
      defaultRecipe(),
      ['light'],
    );
    await vi.waitFor(() => expect(usePhotoPasteStore.getState().running).toBe(false));
    expect(order).toEqual(['a', 'b', 'c']);
    expect(usePhotoPasteStore.getState()).toMatchObject({ total: 3, done: 3, failed: ['B.jpg'] });
  });

  it('adds to a running queue', async () => {
    let release: () => void = () => undefined;
    setPasteRunner(() => new Promise<void>((r) => (release = r)));
    usePhotoPasteStore.getState().start([{ id: 'a', name: 'A' }], defaultRecipe(), ['light']);
    usePhotoPasteStore.getState().start([{ id: 'b', name: 'B' }], defaultRecipe(), ['light']);
    expect(usePhotoPasteStore.getState().total).toBe(2);
    release();
    await flush();
    release();
    await vi.waitFor(() => expect(usePhotoPasteStore.getState().done).toBe(2));
  });
});
