/**
 * @file useOfficeSave.test.tsx
 * @description The office editor's saving: automatic after the quiet spell (never during an open cell entry), Ctrl/Cmd+S at once, and what the docked bar's save indicator says for a conflict, a failure and a read-only file.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const lockApi = vi.hoisted(() => ({ saveUnderOfficeLock: vi.fn() }));
vi.mock('@/api/builtinOfficeApi', () => lockApi);
vi.mock('@tanstack/react-router', () => ({ useBlocker: () => ({ status: 'idle' }) }));
vi.mock('@/items/edit/saveFile', () => ({ saveFileBytes: vi.fn() }));

const { AUTOSAVE_MS, useOfficeSave } = await import('./useOfficeSave');
const { useSaveStatusStore } = await import('@/stores/saveStatusStore');

const item = makeItem({ id: 'd1', type: 'file', name: 'plan.docx' });
const pane = { save: vi.fn(async () => ({ bytes: new Uint8Array([1]), version: 'v1' })), entering: vi.fn(() => false) };

function setup(lock = 'L1', notice = '') {
  return renderHook(() => useOfficeSave({ item, lock, openedVersionRef: { current: 'o1' }, pane: () => pane, lost: null, notice, onCopied: () => undefined }));
}

beforeEach(() => {
  vi.useFakeTimers();
  lockApi.saveUnderOfficeLock.mockReset().mockResolvedValue({ status: 'saved', version: 'o2' });
  pane.save.mockClear();
  pane.entering.mockReset().mockReturnValue(false);
  useSaveStatusStore.setState({ itemId: null, phase: 'idle', problem: null });
});
afterEach(() => vi.useRealTimers());

describe('useOfficeSave', () => {
  it('saves once typing has stopped for the quiet spell', async () => {
    const { result } = setup();
    act(() => result.current.onChange('v1'));
    await act(async () => vi.advanceTimersByTime(AUTOSAVE_MS - 100));
    expect(lockApi.saveUnderOfficeLock).not.toHaveBeenCalled();
    act(() => result.current.onChange('v1'));
    await act(async () => vi.advanceTimersByTime(AUTOSAVE_MS - 100));
    expect(lockApi.saveUnderOfficeLock).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(200));
    expect(lockApi.saveUnderOfficeLock).toHaveBeenCalledWith('d1', 'L1', 'o1', expect.any(Uint8Array));
    expect(result.current.state.status).toBe('saved');
    expect(useSaveStatusStore.getState().phase).toBe('saved');
  });

  it('waits while a cell entry is open: a save would commit it half-typed', async () => {
    const { result } = setup();
    pane.entering.mockReturnValue(true);
    act(() => result.current.onChange('v1'));
    await act(async () => vi.advanceTimersByTime(AUTOSAVE_MS * 3));
    expect(pane.save).not.toHaveBeenCalled();
    // The entry is written: the next quiet spell saves.
    pane.entering.mockReturnValue(false);
    await act(async () => vi.advanceTimersByTime(AUTOSAVE_MS));
    expect(pane.save).toHaveBeenCalledTimes(1);
    expect(result.current.state.status).toBe('saved');
  });

  it('saves at once on Ctrl+S', async () => {
    const { result } = setup();
    act(() => result.current.onChange('v1'));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
    });
    expect(lockApi.saveUnderOfficeLock).toHaveBeenCalledTimes(1);
    expect(result.current.state.status).toBe('saved');
  });

  it('says "Changed elsewhere" for a conflict and "Could not save" for a failure', async () => {
    lockApi.saveUnderOfficeLock.mockResolvedValueOnce({ status: 'conflict' });
    const { result } = setup();
    await act(async () => void (await result.current.save()));
    expect(useSaveStatusStore.getState()).toMatchObject({ phase: 'failed', problem: 'Changed elsewhere' });
    lockApi.saveUnderOfficeLock.mockResolvedValueOnce({ status: 'error', message: 'offline' });
    await act(async () => void (await result.current.save('overwrite')));
    expect(lockApi.saveUnderOfficeLock).toHaveBeenLastCalledWith('d1', 'L1', '', expect.any(Uint8Array));
    expect(useSaveStatusStore.getState()).toMatchObject({ phase: 'failed', problem: null });
  });

  it('never saves a read-only file and names who holds it', async () => {
    const { result, unmount } = setup('', 'Anna is editing');
    expect(useSaveStatusStore.getState()).toMatchObject({ phase: 'failed', problem: 'Anna is editing' });
    await act(async () => void (await result.current.save()));
    expect(lockApi.saveUnderOfficeLock).not.toHaveBeenCalled();
    unmount();
    expect(useSaveStatusStore.getState()).toMatchObject({ phase: 'idle', problem: null });
  });
});
