/**
 * @file useAlbumDropTarget.test.tsx
 * @description Tests dropping photos on an album: one request adds them all, the drop hint says "Add 2 photos to Lisbon", the toast can undo, and documents or smart albums are refused without a request.
 * Used by: Vitest.
 */
import { createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useDragStore } from '@/stores/dragStore';
import { useToastStore } from '@frameer/components';
import type { Item } from '@/items/types';

const editAlbum = vi.fn();
vi.mock('@/api/albumsApi', () => ({ editAlbum: (...args: unknown[]) => editAlbum(...args) }));

const { useAlbumDropTarget } = await import('./useAlbumDropTarget');
const { DropHint } = await import('./DropHint');

function Card({ album }: { album: Item }) {
  const drop = useAlbumDropTarget(album);
  return <div data-testid="card" data-hover={drop.hovered} data-refused={drop.refused} {...drop.handlers} />;
}

const dt = { types: [] as string[], dropEffect: 'none', effectAllowed: 'none', setData: vi.fn(), getData: () => '' };
const fire = (type: 'dragOver' | 'drop' | 'dragLeave', element: Element) => {
  const event = createEvent[type](element, { dataTransfer: dt });
  Object.defineProperties(event, { clientX: { value: 5 }, clientY: { value: 5 } });
  fireEvent(element, event);
};

const photo = (id: string) => makeItem({ id, type: 'file', mime: 'image/jpeg', name: `${id}.jpg` });
const lisbon = makeItem({ id: 'al', type: 'album', name: 'Lisbon.dalbum', excerpt: 'Album' });
const smart = makeItem({ id: 'sa', type: 'album', name: 'Faves.dalbum', excerpt: 'Smart album · starred' });

beforeEach(() => {
  editAlbum.mockReset();
  editAlbum.mockResolvedValue({ added: 2, removed: 0, count: 2 });
  useDragStore.getState().end();
  useToastStore.setState({ toasts: [] });
});
afterEach(() => useDragStore.getState().end());

describe('useAlbumDropTarget', () => {
  it('lights up under photos, says what the drop does, and adds them all in one request on drop', async () => {
    useDragStore.getState().start([photo('p1'), photo('p2')]);
    render(
      <>
        <Card album={lisbon} />
        <DropHint />
      </>,
    );
    fire('dragOver', screen.getByTestId('card'));
    expect(screen.getByTestId('card')).toHaveAttribute('data-hover', 'true');
    expect(screen.getByTestId('card')).toHaveAttribute('data-refused', 'false');
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('Add 2 photos to Lisbon');

    fire('drop', screen.getByTestId('card'));
    await waitFor(() => expect(editAlbum).toHaveBeenCalledTimes(1));
    expect(editAlbum).toHaveBeenCalledWith('al', { add: ['p1', 'p2'] });
    expect(useDragStore.getState().items).toEqual([]);
    await waitFor(() => expect(useToastStore.getState().toasts.some((t) => t.message === 'Added 2 photos to Lisbon' && t.onUndo !== undefined)).toBe(true));
  });

  it('Undo in the toast removes the photos again', async () => {
    useDragStore.getState().start([photo('p1'), photo('p2')]);
    render(<Card album={lisbon} />);
    fire('drop', screen.getByTestId('card'));
    await waitFor(() => expect(useToastStore.getState().toasts.length).toBe(1));
    useToastStore.getState().toasts[0]?.onUndo?.();
    await waitFor(() => expect(editAlbum).toHaveBeenLastCalledWith('al', { remove: ['p1', 'p2'] }));
  });

  it('refuses a document and says why, with no request', () => {
    useDragStore.getState().start([photo('p1'), makeItem({ id: 'd', type: 'file', mime: 'application/pdf' })]);
    render(
      <>
        <Card album={lisbon} />
        <DropHint />
      </>,
    );
    fire('dragOver', screen.getByTestId('card'));
    expect(screen.getByTestId('card')).toHaveAttribute('data-refused', 'true');
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('Only photos and videos can go in an album');
    fire('drop', screen.getByTestId('card'));
    expect(editAlbum).not.toHaveBeenCalled();
  });

  it('refuses a smart album: it fills itself', () => {
    useDragStore.getState().start([photo('p1')]);
    render(
      <>
        <Card album={smart} />
        <DropHint />
      </>,
    );
    fire('dragOver', screen.getByTestId('card'));
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('A smart album fills itself from its rules');
    fire('drop', screen.getByTestId('card'));
    expect(editAlbum).not.toHaveBeenCalled();
  });
});
