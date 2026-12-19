/**
 * @file preloadShare.test.ts
 * @description Tests that the share dialog's chunk is requested once, on the first pointer move, before any click, and that the warm-up stand-in leaves the store again.
 * Used by: Vitest.
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { isWarmItem, useShareDialogStore } from '@/stores/shareDialogStore';

const loaded = vi.hoisted(() => vi.fn());
vi.mock('./ShareDialog', () => {
  loaded();
  return { ShareDialog: () => null };
});

describe('useShareDialogPreload', () => {
  it('loads the dialog once, at the first pointer move', async () => {
    const { useShareDialogPreload } = await import('./preloadShare');
    renderHook(() => useShareDialogPreload());
    expect(loaded).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pointermove'));
    window.dispatchEvent(new Event('pointermove'));
    await vi.waitFor(() => expect(loaded).toHaveBeenCalledTimes(1));
    // The host renders the lazy dialog once with nothing to show, then lets go.
    await vi.waitFor(() => expect(isWarmItem(useShareDialogStore.getState().item)).toBe(true));
    await vi.waitFor(() => expect(useShareDialogStore.getState().item).toBeNull(), { timeout: 1500 });
  });
});
