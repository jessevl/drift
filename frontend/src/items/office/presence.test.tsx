/**
 * @file presence.test.tsx
 * @description Tests the editing presence UI: the realtime hook (only online), the Drive "Editing" chip, and Quick Look's facepile and "Open in editor" tool.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const api = vi.hoisted(() => ({ listEditing: vi.fn(), subscribeToEditing: vi.fn(), unsubscribe: vi.fn() }));
vi.mock('@/api/officeApi', () => api);
const push = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('@/items/actions/operations', () => ({ downloadItems: vi.fn() }));
vi.mock('@/items/quicklook/useItemFacts', () => ({ useLocationName: () => 'Team', useVersionLabel: () => '', useItemMeta: () => null }));

import { useOfficePresenceStore } from '@/stores/officePresenceStore';
import { useSyncStore } from '@/stores/syncStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { QuickLookHeader } from '@/items/quicklook/QuickLookHeader';
import { EditingMark } from './EditingMark';
import { STALE_MS } from '@/stores/officePresenceStore';
import { SWEEP_MS, useOfficePresence } from './useOfficePresence';

const doc = makeItem({ id: 'd1', type: 'file', name: 'plan.docx' });

beforeEach(() => {
  api.listEditing.mockReset().mockResolvedValue({ d1: [{ user: 'u2', name: 'Ada' }] });
  api.unsubscribe.mockReset();
  api.subscribeToEditing.mockReset().mockReturnValue(api.unsubscribe);
  useOfficePresenceStore.getState().clear();
  const workspace = { id: 'w1', name: 'Team', owner: 'u1', isPersonal: false, storageUsed: 0, rootCount: 0, role: 'owner' as const };
  useWorkspaceStore.setState({ currentWorkspaceId: 'w1', workspaces: [workspace], currentWorkspace: workspace });
  useSyncStore.setState({ isOnline: true });
  push.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useOfficePresence', () => {
  it('fetches one snapshot, applies pushes, never polls, and unsubscribes on unmount', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { unmount } = renderHook(() => useOfficePresence());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(api.subscribeToEditing).toHaveBeenCalledWith('w1', expect.any(Function));
    expect(api.listEditing).toHaveBeenCalledTimes(1);
    expect(useOfficePresenceStore.getState().byItem.d1?.[0]?.name).toBe('Ada');

    const push = api.subscribeToEditing.mock.calls[0]?.[1] as (message: { item: string; user: string; name: string; editing: boolean }) => void;
    act(() => push({ item: 'd2', user: 'u3', name: 'Bo', editing: true }));
    expect(useOfficePresenceStore.getState().byItem.d2).toEqual([{ user: 'u3', name: 'Bo' }]);
    act(() => push({ item: 'd2', user: 'u3', name: 'Bo', editing: false }));
    expect(useOfficePresenceStore.getState().byItem.d2).toBeUndefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SWEEP_MS * 3);
    });
    expect(api.listEditing).toHaveBeenCalledTimes(1);
    unmount();
    expect(api.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('drops a person the server stopped repeating', () => {
    const store = useOfficePresenceStore.getState();
    store.apply({ item: 'd1', user: 'u2', name: 'Ada', editing: true }, 1000);
    store.apply({ item: 'd1', user: 'u3', name: 'Bo', editing: true }, 1000 + STALE_MS);
    store.sweep(1000 + STALE_MS + 1);
    expect(useOfficePresenceStore.getState().byItem.d1).toEqual([{ user: 'u3', name: 'Bo' }]);
    store.sweep(1000 + STALE_MS * 3);
    expect(useOfficePresenceStore.getState().byItem.d1).toBeUndefined();
  });

  it('does nothing offline', async () => {
    useSyncStore.setState({ isOnline: false });
    renderHook(() => useOfficePresence());
    await act(async () => undefined);
    expect(api.listEditing).not.toHaveBeenCalled();
    expect(api.subscribeToEditing).not.toHaveBeenCalled();
  });

  it('keeps the last answer when the snapshot fails', async () => {
    useOfficePresenceStore.setState({ byItem: { d1: [{ user: 'u2', name: 'Ada' }] } });
    api.listEditing.mockRejectedValue(new Error('offline'));
    await useOfficePresenceStore.getState().refresh('w1');
    expect(useOfficePresenceStore.getState().byItem.d1).toHaveLength(1);
  });
});

describe('EditingMark', () => {
  it('shows a chip with the editors\' names for a file someone has open, and nothing otherwise', () => {
    useOfficePresenceStore.setState({ byItem: { d1: [{ user: 'u2', name: 'Ada' }, { user: 'u3', name: '' }] } });
    const { rerender, container } = render(<EditingMark itemId="d1" />);
    const chip = screen.getByText('Editing').closest('span[title]');
    expect(chip?.getAttribute('title')).toBe('Being edited by Ada, Someone');
    rerender(<EditingMark itemId="other" />);
    expect(container.firstChild).toBeNull();
  });
});

describe('QuickLookHeader with the editor', () => {
  const header = () => render(<QuickLookHeader item={doc} infoOpen={false} onToggleInfo={() => undefined} historyOpen={false} onClose={() => undefined} />);

  it('has an Open in editor tool that opens the file in the editor view, and a facepile of the people editing', () => {
    useOfficePresenceStore.setState({ byItem: { d1: [{ user: 'u2', name: 'Ada' }] } });
    header();
    expect(screen.getByTestId('editing-facepile').getAttribute('aria-label')).toBe('Being edited by Ada');
    fireEvent.click(screen.getByRole('button', { name: 'Open in editor' }));
    expect(push).toHaveBeenCalledWith('/i/d1');
  });

  it('has no tool for a file the editor does not open, and keeps the tool offline (the editor then opens read-only)', () => {
    render(<QuickLookHeader item={makeItem({ id: 'z1', type: 'file', name: 'notes.zip' })} infoOpen={false} onToggleInfo={() => undefined} historyOpen={false} onClose={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Open in editor' })).toBeNull();
    expect(screen.queryByTestId('editing-facepile')).toBeNull();
    cleanup();
    useSyncStore.setState({ isOnline: false });
    header();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Open in editor' }).disabled).toBe(false);
  });
});
