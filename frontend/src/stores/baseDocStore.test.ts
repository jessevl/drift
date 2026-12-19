/**
 * @file baseDocStore.test.ts
 * @description The base document loads once the device holds the base: a base opened right after it was made is asked for again until it arrives. A change to a locked view is refused before it is sent.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ensureDoc = vi.fn();
const toastError = vi.fn();
const offlineUpdateItem = vi.fn();
vi.mock('@/sync/engine', () => ({ syncEngine: { ensureDoc: (id: string) => ensureDoc(id), subscribe: () => () => undefined } }));
vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: (...args: unknown[]) => offlineUpdateItem(...args) }));
vi.mock('@frameer/components', () => ({ toastError: (message: string) => toastError(message) }));

import { setViewLocked } from '@/items/bases/locks';
import { emptyBaseDoc, type BaseDoc } from '@/items/bases/types';
import { DOC_RETRY_MS, useBaseDocStore } from './baseDocStore';

const found = { item: { id: 'b1' }, doc: { version: 1, fields: {}, views: {}, primaryField: '' } };

beforeEach(() => {
  ensureDoc.mockReset();
  toastError.mockReset();
  offlineUpdateItem.mockReset();
  useBaseDocStore.getState().reset();
  vi.useFakeTimers();
});

describe('ensure', () => {
  it('asks again while the device does not hold the base, then keeps the document', async () => {
    ensureDoc.mockResolvedValueOnce({ item: null, doc: null }).mockResolvedValueOnce({ item: null, doc: null }).mockResolvedValue(found);
    const loading = useBaseDocStore.getState().ensure('b1');
    await vi.advanceTimersByTimeAsync(DOC_RETRY_MS * 3);
    await loading;
    expect(ensureDoc).toHaveBeenCalledTimes(3);
    expect(useBaseDocStore.getState().docs.b1).toBeDefined();
  });

  it('reads once when the base is there', async () => {
    ensureDoc.mockResolvedValue(found);
    await useBaseDocStore.getState().ensure('b1');
    expect(ensureDoc).toHaveBeenCalledTimes(1);
  });
});

describe('update and locked views', () => {
  const rename = (id: string, name: string) => (d: BaseDoc): BaseDoc => {
    const view = d.views[id];
    return view ? { ...d, views: { ...d.views, [id]: { ...view, name } } } : d;
  };

  it('saves a change to an unlocked view', async () => {
    const doc = emptyBaseDoc();
    const id = doc.viewOrder[0] as string;
    useBaseDocStore.setState({ docs: { b1: doc } });
    await useBaseDocStore.getState().update('b1', rename(id, 'Table'));
    expect(useBaseDocStore.getState().docs.b1?.views[id]?.name).toBe('Table');
    expect(offlineUpdateItem).toHaveBeenCalledTimes(1);
  });

  it('refuses a change to a locked view, says so, and sends nothing; unlocking is allowed', async () => {
    const doc = emptyBaseDoc();
    const id = doc.viewOrder[0] as string;
    useBaseDocStore.setState({ docs: { b1: setViewLocked(doc, id, true) } });
    await useBaseDocStore.getState().update('b1', rename(id, 'Table'));
    expect(useBaseDocStore.getState().docs.b1?.views[id]?.name).toBe('Grid');
    expect(toastError).toHaveBeenCalledWith('The view “Grid” is locked. Unlock it to change it.');
    expect(offlineUpdateItem).not.toHaveBeenCalled();

    await useBaseDocStore.getState().update('b1', (d) => setViewLocked(d, id, false));
    expect(useBaseDocStore.getState().docs.b1?.views[id]?.locked).toBeUndefined();
    expect(offlineUpdateItem).toHaveBeenCalledTimes(1);
  });
});
