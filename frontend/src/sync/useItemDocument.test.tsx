/**
 * @file useItemDocument.test.tsx
 * @description A page opened before its item reached the device's store is asked for again after a short wait, not after 600 ms; a change is kept as a draft the moment it is handed over, and a draft left by a tab that closed before its save is saved when the page is next opened.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ensureDoc = vi.fn();
vi.mock('@/sync/engine', () => ({ syncEngine: { ensureDoc: (...args: unknown[]) => ensureDoc(...args), subscribe: () => () => undefined } }));
const offlineUpdateItem = vi.fn();
vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: (...args: unknown[]) => offlineUpdateItem(...args) }));
vi.mock('@/api/pageVersionsApi', () => ({ sendCheckpoint: vi.fn() }));

const { useItemDocument } = await import('./useItemDocument');
const { docHash, writeDraft, clearAllDrafts } = await import('./pageDraft');

const MISSING = { item: null, doc: null, contentAvailableOffline: false, contentMayBeIncomplete: false };

describe('useItemDocument loading', () => {
  beforeEach(() => ensureDoc.mockReset());

  it('finds a document that lands on the device a moment after the page opens, well inside 300 ms', async () => {
    ensureDoc.mockResolvedValueOnce(MISSING).mockResolvedValue({ item: { id: 'a' }, doc: '{"x":1}', contentAvailableOffline: true, contentMayBeIncomplete: false });
    const started = Date.now();
    const { result } = renderHook(() => useItemDocument('a', { onRemote: () => undefined }));
    await waitFor(() => expect(result.current.document.status).toBe('ready'));
    expect(Date.now() - started).toBeLessThan(300);
    expect(ensureDoc).toHaveBeenCalledTimes(2);
  });
});

describe('useItemDocument drafts', () => {
  beforeEach(() => {
    ensureDoc.mockReset();
    offlineUpdateItem.mockReset();
    offlineUpdateItem.mockResolvedValue(undefined);
    localStorage.clear();
  });

  it('writes the draft a moment after a change is handed over, and removes it once saved; hiding the page writes it at once', async () => {
    ensureDoc.mockResolvedValue({ item: { id: 'a' }, doc: '{"x":1}', contentAvailableOffline: true, contentMayBeIncomplete: false });
    const { result } = renderHook(() => useItemDocument('a', { onRemote: () => undefined, saveDelayMs: 5000 }));
    await waitFor(() => expect(result.current.document.status).toBe('ready'));
    act(() => result.current.save({ x: 2 }));
    await waitFor(() => expect(localStorage.getItem('drift-draft:doc:a')).toBe('{"x":2}'));
    expect(offlineUpdateItem).not.toHaveBeenCalled();
    await act(() => result.current.flush());
    expect(offlineUpdateItem).toHaveBeenCalledWith('a', { doc: { x: 2 } });
    await waitFor(() => expect(localStorage.getItem('drift-draft:doc:a')).toBeNull());
  });

  it('saves a draft left behind when the page is opened again, and shows it', async () => {
    writeDraft('a', docHash('{"x":1}'), '{"x":3}');
    ensureDoc.mockResolvedValueOnce({ item: { id: 'a' }, doc: '{"x":1}', contentAvailableOffline: true, contentMayBeIncomplete: false });
    ensureDoc.mockResolvedValue({ item: { id: 'a' }, doc: '{"x":3}', contentAvailableOffline: true, contentMayBeIncomplete: false });
    const { result } = renderHook(() => useItemDocument('a', { onRemote: () => undefined }));
    await waitFor(() => expect(result.current.document).toEqual({ status: 'ready', doc: '{"x":3}', mayBeIncomplete: false }));
    expect(offlineUpdateItem).toHaveBeenCalledWith('a', { doc: { x: 3 } });
    expect(localStorage.getItem('drift-draft:doc:a')).toBeNull();
  });

  it('drops a draft made from a document that has changed since (another person edited), keeping their content', async () => {
    writeDraft('a', docHash('{"x":1}'), '{"x":3}');
    // The page on the device is now what someone else saved: not the document the draft was made from.
    ensureDoc.mockResolvedValue({ item: { id: 'a' }, doc: '{"x":9}', contentAvailableOffline: true, contentMayBeIncomplete: false });
    const { result } = renderHook(() => useItemDocument('a', { onRemote: () => undefined }));
    await waitFor(() => expect(result.current.document).toEqual({ status: 'ready', doc: '{"x":9}', mayBeIncomplete: false }));
    expect(offlineUpdateItem).not.toHaveBeenCalled();
    expect(localStorage.getItem('drift-draft:doc:a')).toBeNull();
  });

  it('treats a document that differs only in key order as the same base', () => {
    expect(docHash('{"a":1,"b":{"c":2,"d":3}}')).toBe(docHash('{"b":{"d":3,"c":2},"a":1}'));
    expect(docHash('{"a":1}')).not.toBe(docHash('{"a":2}'));
  });

  it('clearAllDrafts removes every draft and nothing else', () => {
    writeDraft('a', 'h', '{"x":1}');
    writeDraft('b', 'h', '{"x":2}');
    localStorage.setItem('drift-other', 'keep');
    clearAllDrafts();
    expect(Object.keys(localStorage)).toEqual(['drift-other']);
  });

  it('writes the draft at once when the page is hidden', async () => {
    ensureDoc.mockResolvedValue({ item: { id: 'a' }, doc: '{"x":1}', contentAvailableOffline: true, contentMayBeIncomplete: false });
    const { result } = renderHook(() => useItemDocument('a', { onRemote: () => undefined, saveDelayMs: 5000 }));
    await waitFor(() => expect(result.current.document.status).toBe('ready'));
    act(() => result.current.save({ x: 5 }));
    window.dispatchEvent(new Event('pagehide'));
    expect(localStorage.getItem('drift-draft:doc:a')).toBe('{"x":5}');
  });

  for (const landed of [null, '{"x":2}']) {
    it(`a page left at once keeps its last change, also when the save before it ${landed ? 'did' : 'did not'} reach the store`, async () => {
      ensureDoc.mockResolvedValue({ item: { id: 'a' }, doc: '{"x":1}', contentAvailableOffline: true, contentMayBeIncomplete: false });
      // The store never finishes a write: the page is unloading.
      offlineUpdateItem.mockReturnValue(new Promise(() => undefined));
      const first = renderHook(() => useItemDocument('a', { onRemote: () => undefined, saveDelayMs: 5000 }));
      await waitFor(() => expect(first.result.current.document.status).toBe('ready'));
      act(() => first.result.current.save({ x: 2 }));
      window.dispatchEvent(new Event('pagehide'));
      // A last change arrives between the page hiding and its unload, and is handed over too.
      act(() => first.result.current.save({ x: 3 }));
      window.dispatchEvent(new Event('pagehide'));
      expect(localStorage.getItem('drift-draft:doc:a')).toBe('{"x":3}');
      first.unmount();
      offlineUpdateItem.mockReset();
      offlineUpdateItem.mockResolvedValue(undefined);
      ensureDoc.mockReset();
      ensureDoc.mockResolvedValueOnce({ item: { id: 'a' }, doc: landed ?? '{"x":1}', contentAvailableOffline: true, contentMayBeIncomplete: false });
      ensureDoc.mockResolvedValue({ item: { id: 'a' }, doc: '{"x":3}', contentAvailableOffline: true, contentMayBeIncomplete: false });
      const second = renderHook(() => useItemDocument('a', { onRemote: () => undefined }));
      await waitFor(() => expect(second.result.current.document).toEqual({ status: 'ready', doc: '{"x":3}', mayBeIncomplete: false }));
      expect(offlineUpdateItem).toHaveBeenCalledWith('a', { doc: { x: 3 } });
    });
  }
});
