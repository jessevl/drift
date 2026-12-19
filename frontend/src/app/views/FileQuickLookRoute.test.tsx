/**
 * @file FileQuickLookRoute.test.tsx
 * @description `/i/<id>` for a file opens Quick Look over the folder, closing goes to the folder, and leaving the route closes Quick Look without navigating, and Quick Look's copy is completed when the file's full record arrives after the drive pane's compact row, and a burst opened from Photos steps through its own frames.
 */
import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@/items/types';

const push = vi.fn();
// One router object, as the real one: a new one per render would re-run the route's effect.
const router = { history: { push } };
vi.mock('@tanstack/react-router', () => ({ useRouter: () => router }));
vi.mock('@/features/drive/photos/PhotosView', () => ({ PhotosView: () => <div data-testid="photos" /> }));
const fetchMediaGroup = vi.fn();
vi.mock('@/api/mediaGroupApi', () => ({ fetchMediaGroup: (id: string) => fetchMediaGroup(id) }));
vi.mock('@/features/drive/DriveStage', () => ({ DriveStage: ({ folderId }: { folderId?: string }) => <div data-testid="backdrop">{folderId ?? 'root'}</div> }));

const { FileQuickLookRoute } = await import('./FileQuickLookRoute');
const { closeTargetOf } = await import('@/items/hrefs');
const { useQuickLookStore } = await import('@/stores/quickLookStore');
const { usePhotosContextStore } = await import('@/stores/photosContextStore');

const file = (over: Partial<Item> = {}): Item => ({ id: 'f1', name: 'a.png', type: 'file', parent: 'dir', ...over }) as Item;

afterEach(() => {
  useQuickLookStore.setState({ open: false, items: [], index: 0, onClose: null });
  usePhotosContextStore.setState({ origin: null, filter: 'all', zoom: 'days', focusId: null, focusAt: null });
  push.mockClear();
});

describe('closeTargetOf', () => {
  it('goes to the folder, or the drive root', () => {
    expect(closeTargetOf({ parent: 'dir' })).toBe('/drive/f/dir');
    expect(closeTargetOf({ parent: '' })).toBe('/drive');
  });
});

describe('FileQuickLookRoute', () => {
  it('opens Quick Look on the file over its folder', () => {
    const { getByTestId } = render(<FileQuickLookRoute item={file()} />);
    expect(getByTestId('backdrop').textContent).toBe('dir');
    const state = useQuickLookStore.getState();
    expect(state.open).toBe(true);
    expect(state.items[state.index]?.id).toBe('f1');
  });

  it('follows the photo shown in the address once the stepping rests, without going through the router', async () => {
    const replaceState = vi.spyOn(History.prototype, 'replaceState');
    usePhotosContextStore.setState({ origin: { items: [file({ id: 'p1' }), file({ id: 'p2' }), file({ id: 'p3' })] } as never });
    render(<FileQuickLookRoute item={file({ id: 'p1' })} />);
    useQuickLookStore.getState().step(1);
    useQuickLookStore.getState().step(1);
    expect(replaceState).not.toHaveBeenCalled(); // still stepping
    await waitFor(() => expect(replaceState).toHaveBeenCalledTimes(1), { timeout: 1500 });
    expect(replaceState.mock.calls[0]?.[2]).toBe('/i/p3');
    expect(push).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });

  it('goes to the folder when Quick Look closes', () => {
    render(<FileQuickLookRoute item={file()} />);
    useQuickLookStore.getState().close();
    expect(push).toHaveBeenCalledWith('/drive/f/dir');
  });

  it('closes Quick Look on unmount without navigating', () => {
    const { unmount } = render(<FileQuickLookRoute item={file()} />);
    unmount();
    expect(useQuickLookStore.getState().open).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  it('opened from Photos, shows Photos behind, steps through the timeline and closes back to Photos at that photo', () => {
    const photos = [file({ id: 'p1', parent: 'a' }), file({ id: 'p2', parent: 'b' })];
    usePhotosContextStore.getState().openFrom(photos, 'p2');
    const { getByTestId } = render(<FileQuickLookRoute item={photos[1] as Item} />);
    expect(getByTestId('photos')).toBeInTheDocument();
    expect(useQuickLookStore.getState().items.map((item) => item.id)).toEqual(['p1', 'p2']);
    useQuickLookStore.getState().step(-1);
    useQuickLookStore.getState().close();
    expect(usePhotosContextStore.getState().focusId).toBe('p1');
    expect(push).toHaveBeenCalledWith('/drive/photos');
  });

  it('opens a burst on its own frames when the route only has the compact row without the media group', async () => {
    const cover = file({ id: 'b1', mediaGroup: 'burst:B', groupCount: 3 });
    const frames = [cover, file({ id: 'b2', mediaGroup: 'burst:B' }), file({ id: 'b3', mediaGroup: 'burst:B' })];
    fetchMediaGroup.mockResolvedValueOnce({ group: 'burst:B', kind: 'burst', cover: 'b1', members: frames });
    usePhotosContextStore.getState().openFrom([file({ id: 'p1' }), cover, file({ id: 'p3' })], 'b1');
    render(<FileQuickLookRoute item={file({ id: 'b1' })} />);
    await waitFor(() => expect(useQuickLookStore.getState().items.map((item) => item.id)).toEqual(['b1', 'b2', 'b3']));
    expect(fetchMediaGroup).toHaveBeenCalledWith('b1');
  });

  it('ignores a Photos origin that does not hold the file', () => {
    usePhotosContextStore.getState().openFrom([file({ id: 'other' })], 'other');
    const { getByTestId } = render(<FileQuickLookRoute item={file()} />);
    expect(getByTestId('backdrop').textContent).toBe('dir');
    useQuickLookStore.getState().close();
    expect(push).toHaveBeenCalledWith('/drive/f/dir');
  });

  it('takes the thumbnails and meta when the file arrives in full after the drive pane’s compact row', () => {
    const compact = file({ currentVersion: 'v1', thumbs: null, thumbHash: '', meta: null });
    const { rerender } = render(<FileQuickLookRoute item={compact} />);
    expect(useQuickLookStore.getState().items[0]?.thumbs).toBeNull();
    rerender(<FileQuickLookRoute item={{ ...compact, thumbs: { m: 'abc' }, thumbHash: 'hash', meta: { width: 4, height: 3 } }} />);
    expect(useQuickLookStore.getState().items[0]).toMatchObject({ id: 'f1', thumbs: { m: 'abc' }, thumbHash: 'hash', meta: { width: 4, height: 3 } });
  });
});
