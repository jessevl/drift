/**
 * @file BurstBar.test.tsx
 * @description Tests the burst controls of Quick Look: nothing outside a burst, Make cover moves the cover flag and tells Photos to reload, Keep only this drops the other frames from the filmstrip and offers an Undo.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { usePhotosContextStore } from '@/stores/photosContextStore';
import { useQuickLookStore } from '@/stores/quickLookStore';

const api = { cover: vi.fn(), keep: vi.fn() };
vi.mock('@/api/mediaGroupApi', () => ({ makeBurstCover: (id: string) => api.cover(id), keepOnlyThisFrame: (id: string) => api.keep(id) }));
const toasts: { message: string; onUndo?: () => void }[] = [];
vi.mock('@frameer/components', () => ({ toastError: vi.fn(), useToastStore: { getState: () => ({ addToast: (t: { message: string }) => toasts.push(t) }) } }));
import { BurstBar } from './BurstBar';

const frame = (id: string, hidden: boolean) => makeItem({ id, type: 'file', mime: 'image/jpeg', mediaGroup: 'burst:B', groupCount: 3, timelineHidden: hidden });

describe('BurstBar', () => {
  beforeEach(() => {
    toasts.length = 0;
    api.cover.mockReset().mockResolvedValue(undefined);
    api.keep.mockReset().mockResolvedValue(['a', 'c']);
    useQuickLookStore.setState({ items: [frame('a', false), frame('b', true), frame('c', true)], index: 1, open: true });
  });

  it('renders nothing outside a burst', () => {
    const { container } = render(<BurstBar item={makeItem({ id: 'p', type: 'file', mime: 'image/jpeg' })} />);
    expect(container.firstChild).toBeNull();
  });

  it('makes the shown frame the cover', async () => {
    const before = usePhotosContextStore.getState().revision;
    render(<BurstBar item={frame('b', true)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Make cover' }));
    await waitFor(() => expect(api.cover).toHaveBeenCalledWith('b'));
    await waitFor(() => expect(useQuickLookStore.getState().items.map((i) => i.timelineHidden)).toEqual([true, false, true]));
    // The window reloads once the queued write has gone out (the sync queue is empty here).
    await waitFor(() => expect(usePhotosContextStore.getState().revision).toBe(before + 1));
  });

  it('keeps only the shown frame and offers an undo', async () => {
    render(<BurstBar item={frame('b', true)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep only this' }));
    await waitFor(() => expect(useQuickLookStore.getState().items.map((i) => i.id)).toEqual(['b']));
    expect(toasts[0]?.message).toBe('Moved 2 frames to the trash');
    expect(toasts[0]?.onUndo).toBeTypeOf('function');
  });

  it('counts the burst’s frames, not the other photos Quick Look holds', () => {
    useQuickLookStore.setState({ items: [makeItem({ id: 'x', type: 'file', mime: 'image/jpeg' }), frame('a', false), frame('b', true), frame('c', true)], index: 2 });
    render(<BurstBar item={frame('b', true)} />);
    expect(screen.getByText('Burst · 3 photos')).toBeInTheDocument();
  });

  it('the cover has nothing to make', () => {
    render(<BurstBar item={frame('a', false)} />);
    expect((screen.getByRole('button', { name: 'Cover' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
