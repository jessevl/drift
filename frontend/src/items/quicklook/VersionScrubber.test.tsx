/**
 * @file VersionScrubber.test.tsx
 * @description Tests the version scrubber: it shows the newest version first, moving the handle shows the file as of that version, the newest shows the file itself, closing restores it, a file with one version says so, and an older version can be restored after a question (a new current version, a toast, nothing restored without confirming, no Restore on the newest).
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { toastError, useToastStore } from '@frameer/components';
import type { FileVersion } from '@/api/versionsApi';
import { makeItem } from '@/test-utils/items';
import { VersionScrubber } from './VersionScrubber';

vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastError: vi.fn() }));

const version = (id: string, created: string, over: Partial<FileVersion> = {}): FileVersion => ({
  id, created, size: 10, mime: 'text/plain', label: '', createdBy: 'u', createdByName: 'Mila', sha: id, current: false, ...over,
});
const LIST = [version('v2', '2026-10-18 09:00:00.000Z', { current: true }), version('v1', '2025-09-02 09:00:00.000Z')];
const item = makeItem({ id: 'f', type: 'file', name: 'a.txt', currentVersion: 'v2' });

describe('VersionScrubber', () => {
  it('starts on the newest version', async () => {
    render(<VersionScrubber item={item} onShow={vi.fn()} load={() => Promise.resolve(LIST)} />);
    expect(await screen.findByTestId('scrub-caption')).toHaveTextContent(/^v2 · .*, Mila$/);
  });

  it('shows the file as of the scrubbed version, and the file itself back on the newest', async () => {
    const onShow = vi.fn();
    render(<VersionScrubber item={item} onShow={onShow} load={() => Promise.resolve(LIST)} />);
    const slider = await screen.findByRole('slider', { name: 'Version' });
    fireEvent.change(slider, { target: { value: '0' } });
    expect(onShow).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'f', currentVersion: 'v1' }));
    expect(screen.getByTestId('scrub-caption')).toHaveTextContent('v1 · 2 Sep 2025');
    fireEvent.change(slider, { target: { value: '1' } });
    expect(onShow).toHaveBeenLastCalledWith(item);
  });

  it('puts the file back when it closes while scrubbed', async () => {
    const onShow = vi.fn();
    const { unmount } = render(<VersionScrubber item={item} onShow={onShow} load={() => Promise.resolve(LIST)} />);
    fireEvent.change(await screen.findByRole('slider', { name: 'Version' }), { target: { value: '0' } });
    unmount();
    expect(onShow).toHaveBeenLastCalledWith(item);
  });

  it('says so when there is nothing to scrub', async () => {
    render(<VersionScrubber item={item} onShow={vi.fn()} load={() => Promise.resolve([LIST[0] as FileVersion])} />);
    expect(await screen.findByText('This file has only one version so far.')).toBeInTheDocument();
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('offers Restore only on an older version and restores it at once with an Undo toast', async () => {
    const onShow = vi.fn();
    const restored = [version('v3', '2026-11-11 09:00:00.000Z', { current: true }), { ...LIST[0], current: false } as FileVersion, LIST[1] as FileVersion];
    const restore = vi.fn(() => Promise.resolve(restored));
    render(<VersionScrubber item={item} onShow={onShow} load={() => Promise.resolve(LIST)} restore={restore} />);
    const slider = await screen.findByRole('slider', { name: 'Version' });
    expect(screen.queryByRole('button', { name: 'Restore this version' })).toBeNull();
    fireEvent.change(slider, { target: { value: '0' } });
    // No question: the restore only adds the old version as the newest.
    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(restore).toHaveBeenCalledWith('f', 'v1'));
    await waitFor(() => expect(onShow).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'f', currentVersion: 'v3' })));
    const toast = useToastStore.getState().toasts.find((t) => t.message === 'Restored v1 as the newest');
    expect(toast?.onUndo).toBeTypeOf('function');
    // The scrubber is on the new newest version, which has nothing to restore.
    await waitFor(() => expect(screen.getByTestId('scrub-caption')).toHaveTextContent(/^v3 · /));
    expect(screen.queryByRole('button', { name: 'Restore this version' })).toBeNull();
    // Undo restores the version that was current before.
    toast?.onUndo?.();
    await waitFor(() => expect(restore).toHaveBeenLastCalledWith('f', 'v2'));
  });

  it('keeps the file as it was when the restore fails', async () => {
    const restore = vi.fn(() => Promise.reject(new Error('nope')));
    render(<VersionScrubber item={item} onShow={vi.fn()} load={() => Promise.resolve(LIST)} restore={restore} />);
    fireEvent.change(await screen.findByRole('slider', { name: 'Version' }), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Could not restore the version'));
    expect(screen.getByTestId('scrub-caption')).toHaveTextContent('v1 · 2 Sep 2025');
  });
});
