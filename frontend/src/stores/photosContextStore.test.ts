/**
 * @file photosContextStore.test.ts
 * @description The Photos change signals: `changed` and `countsChanged` bump the counts at once and again, and `changed` reloads the timeline window, once the sync queue has sent what was written.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSyncStore } from '@/stores/syncStore';
import { usePhotosContextStore } from './photosContextStore';

afterEach(() => useSyncStore.setState({ pendingCount: 0 }));

describe('photosContextStore change signals', () => {
  it('countsChanged bumps the counts now and once more when the queue is empty, never the window', async () => {
    vi.spyOn(useSyncStore.getState(), 'updatePendingCount').mockResolvedValue(undefined);
    const before = usePhotosContextStore.getState();
    useSyncStore.setState({ pendingCount: 1 });
    usePhotosContextStore.getState().countsChanged();
    expect(usePhotosContextStore.getState().countsRevision).toBe(before.countsRevision + 1);
    useSyncStore.setState({ pendingCount: 0 });
    await vi.waitFor(() => expect(usePhotosContextStore.getState().countsRevision).toBe(before.countsRevision + 2));
    expect(usePhotosContextStore.getState().revision).toBe(before.revision);
  });

  it('changed reloads the window only after the queued write went out (an undo is still queued when the toast is pressed)', async () => {
    vi.spyOn(useSyncStore.getState(), 'updatePendingCount').mockResolvedValue(undefined);
    const before = usePhotosContextStore.getState().revision;
    useSyncStore.setState({ pendingCount: 1 });
    usePhotosContextStore.getState().changed();
    await Promise.resolve();
    expect(usePhotosContextStore.getState().revision).toBe(before);
    useSyncStore.setState({ pendingCount: 0 });
    await vi.waitFor(() => expect(usePhotosContextStore.getState().revision).toBe(before + 1));
  });
});
