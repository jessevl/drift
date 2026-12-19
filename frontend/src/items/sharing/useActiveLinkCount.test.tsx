/**
 * @file useActiveLinkCount.test.tsx
 * @description Tests the active link count of the Share pill: it counts only active links, says 0 on an error or without an item, and reads again after the share dialog closes.
 * Used by: Vitest.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useShareDialogStore } from '@/stores/shareDialogStore';

const fetchItemLinks = vi.fn();
vi.mock('@/api/sharingApi', () => ({ fetchItemLinks: (...args: unknown[]) => fetchItemLinks(...args) }));

const { useActiveLinkCount } = await import('./useActiveLinkCount');

beforeEach(() => {
  fetchItemLinks.mockReset();
  useShareDialogStore.setState({ item: null });
});

describe('useActiveLinkCount', () => {
  it('counts the active links only', async () => {
    fetchItemLinks.mockResolvedValue([{ status: 'active' }, { status: 'revoked' }, { status: 'expired' }, { status: 'active' }]);
    const { result } = renderHook(() => useActiveLinkCount('f1'));
    await waitFor(() => expect(result.current).toBe(2));
  });

  it('says 0 without an item and on an error', async () => {
    const none = renderHook(() => useActiveLinkCount(null));
    expect(none.result.current).toBe(0);
    expect(fetchItemLinks).not.toHaveBeenCalled();
    fetchItemLinks.mockRejectedValue(new Error('offline'));
    const failed = renderHook(() => useActiveLinkCount('f1'));
    await waitFor(() => expect(fetchItemLinks).toHaveBeenCalled());
    expect(failed.result.current).toBe(0);
  });

  it('reads again when the share dialog closes', async () => {
    fetchItemLinks.mockResolvedValueOnce([{ status: 'active' }]);
    const { result } = renderHook(() => useActiveLinkCount('f1'));
    await waitFor(() => expect(result.current).toBe(1));
    act(() => useShareDialogStore.getState().open(makeItem({ id: 'f1', type: 'folder' })));
    fetchItemLinks.mockResolvedValueOnce([{ status: 'active' }, { status: 'active' }, { status: 'active' }]);
    act(() => useShareDialogStore.getState().close());
    await waitFor(() => expect(result.current).toBe(3));
  });
});
