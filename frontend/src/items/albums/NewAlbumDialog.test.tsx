/**
 * @file NewAlbumDialog.test.tsx
 * @description Tests the New album dialog's answer: it closes the moment Create is pressed; an album made from a selection stays where you were (the photos are added with an Open on the toast), a plain new album opens.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
const actions = vi.hoisted(() => ({ createManualAlbum: vi.fn(), addToAlbum: vi.fn(), createAlbumGroup: vi.fn(), createSmartAlbum: vi.fn() }));
vi.mock('./albumActions', () => actions);
vi.mock('@/items/smart/RuleBuilder', () => ({ RuleBuilder: () => null }));

const { NewAlbumDialog } = await import('./NewAlbumDialog');
const { useNewAlbumStore } = await import('@/stores/newAlbumStore');

const made = makeItem({ id: 'al1', type: 'album', name: 'Trip.dalbum' });

beforeEach(() => {
  push.mockReset();
  Object.values(actions).forEach((fn) => fn.mockReset());
  actions.createManualAlbum.mockResolvedValue(made);
  actions.addToAlbum.mockResolvedValue(true);
});

describe('NewAlbumDialog', () => {
  it('closes at once and keeps you where you were when it was made from photos; Open on the toast goes in', async () => {
    useNewAlbumStore.getState().show('album', { photos: ['p1', 'p2', 'p3'] });
    render(<NewAlbumDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(useNewAlbumStore.getState().request).toBeNull();
    await waitFor(() => expect(actions.addToAlbum).toHaveBeenCalledTimes(1));
    expect(actions.addToAlbum.mock.calls[0]?.slice(0, 2)).toEqual([made, ['p1', 'p2', 'p3']]);
    expect(push).not.toHaveBeenCalled();
    const open = actions.addToAlbum.mock.calls[0]?.[3] as () => void;
    act(() => open());
    expect(push).toHaveBeenCalledWith('/i/al1');
  });

  it('from photos is only a name: no Smart album switch and no folder place; the plain dialog keeps both', () => {
    useNewAlbumStore.getState().show('album', { photos: ['p1'] });
    const { unmount } = render(<NewAlbumDialog />);
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Smart album' })).toBeNull();
    expect(screen.queryByText(/Lives in/)).toBeNull();
    unmount();
    useNewAlbumStore.getState().show('album');
    render(<NewAlbumDialog />);
    expect(screen.getByRole('button', { name: 'Smart album' })).toBeInTheDocument();
    expect(screen.getByText(/Lives in/)).toBeInTheDocument();
  });

  it('opens a plain new album', async () => {
    useNewAlbumStore.getState().show('album');
    render(<NewAlbumDialog />);
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(useNewAlbumStore.getState().request).toBeNull();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/i/al1'));
    expect(actions.addToAlbum).not.toHaveBeenCalled();
  });
});
