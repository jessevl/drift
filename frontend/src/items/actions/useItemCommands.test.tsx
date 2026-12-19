/**
 * @file useItemCommands.test.tsx
 * @description Tests the two commands behind the context menu's Copy link and Versions rows: the copied address and the toast for a shared item, and the request that opens the side panel on the item's Versions page.
 * Used by: Vitest.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: (m: string) => toastSuccess(m), toastError: (m: string) => toastError(m) }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));
const fetchItemLinks = vi.fn();
vi.mock('@/api/sharingApi', () => ({ fetchItemLinks: (...args: unknown[]) => fetchItemLinks(...args) }));

const { useItemCommands } = await import('./useItemCommands');
const { useVersionsRequestStore } = await import('@/stores/versionsRequestStore');
const { useSelectionStore } = await import('@/stores/selectionStore');
const { useNavigationStore } = await import('@/stores/navigationStore');

const writeText = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  useVersionsRequestStore.setState({ itemId: null });
});

describe('copyLink', () => {
  const page = makeItem({ id: 'p1', type: 'page', name: 'Budget.dpage' });

  it('copies the address of the item in the app and says who it opens for', async () => {
    fetchItemLinks.mockResolvedValue([]);
    const { result } = renderHook(() => useItemCommands());
    result.current.copyLink(page);
    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/i/p1`);
    expect(toastSuccess).toHaveBeenCalledWith('Link copied. It opens for workspace members.');
  });

  it('says so when the item is shared by a public link', async () => {
    fetchItemLinks.mockResolvedValue([{ id: 'l', status: 'active' }]);
    const { result } = renderHook(() => useItemCommands());
    result.current.copyLink(page);
    await vi.waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(toastSuccess.mock.calls[0]?.[0]).toMatch(/shared by a public link/);
  });

  it('reports a refused copy', async () => {
    writeText.mockRejectedValue('denied');
    const { result } = renderHook(() => useItemCommands());
    result.current.copyLink(page);
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith('Could not copy the link'));
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

describe('versions', () => {
  it('selects the item, opens the side panel and asks for its Versions page once', () => {
    const file = makeItem({ id: 'f1', type: 'file', name: 'a.pdf' });
    const { result } = renderHook(() => useItemCommands());
    result.current.versions(file);
    expect(useNavigationStore.getState().sidePanelOpen).toBe(true);
    expect([...useSelectionStore.getState().getSelected()].map((ref) => ref.id)).toEqual(['f1']);
    expect(useVersionsRequestStore.getState().take('other')).toBe(false);
    expect(useVersionsRequestStore.getState().take('f1')).toBe(true);
    expect(useVersionsRequestStore.getState().take('f1')).toBe(false);
  });
});
