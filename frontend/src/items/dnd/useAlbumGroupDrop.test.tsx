/**
 * @file useAlbumGroupDrop.test.tsx
 * @description Tests the Albums page's two other drop targets: an album group takes albums and groups (one move request, a hint) and refuses photos without a request, and the dashed tile hands dropped photos to its callback and refuses documents.
 * Used by: Vitest.
 */
import { createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useDragStore } from '@/stores/dragStore';
import type { Item } from '@/items/types';

const moveItemsTo = vi.fn(() => Promise.resolve(true));
vi.mock('../actions/operations', () => ({ moveItemsTo: (...args: unknown[]) => moveItemsTo(...(args as [])), copyItemsTo: vi.fn(), movePagesOnto: vi.fn() }));

const { useAlbumGroupDrop, useNewAlbumTileDrop } = await import('./useAlbumGroupDrop');
const { DropHint } = await import('./DropHint');

function Group({ group }: { group: Item }) {
  const drop = useAlbumGroupDrop(group);
  return <div data-testid="group" data-hover={drop.hovered} data-refused={drop.refused} {...drop.handlers} />;
}

function Tile({ onPhotos }: { onPhotos: (photos: Item[]) => void }) {
  const drop = useNewAlbumTileDrop(onPhotos);
  return <div data-testid="tile" data-hover={drop.hovered} data-refused={drop.refused} {...drop.handlers} />;
}

const dt = { types: [] as string[], dropEffect: 'none', effectAllowed: 'none', setData: vi.fn(), getData: () => '' };
const fire = (type: 'dragOver' | 'drop', element: Element) => {
  const event = createEvent[type](element, { dataTransfer: dt });
  Object.defineProperties(event, { clientX: { value: 5 }, clientY: { value: 5 } });
  fireEvent(element, event);
};

const photo = (id: string) => makeItem({ id, type: 'file', mime: 'image/jpeg', name: `${id}.jpg` });
const album = (id: string) => makeItem({ id, type: 'album', name: `${id}.dalbum`, excerpt: 'Album' });
const portugal = makeItem({ id: 'g1', type: 'folder', name: 'Portugal', path: '/albums/' });

beforeEach(() => {
  moveItemsTo.mockClear();
  useDragStore.getState().end();
});
afterEach(() => useDragStore.getState().end());

describe('an album group as a drop target', () => {
  it('moves dragged albums inside it, and says so', async () => {
    useDragStore.getState().start([album('a1'), album('a2')]);
    render(
      <>
        <Group group={portugal} />
        <DropHint />
      </>,
    );
    fire('dragOver', screen.getByTestId('group'));
    expect(screen.getByTestId('group')).toHaveAttribute('data-hover', 'true');
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('Move 2 items to Portugal');

    fire('drop', screen.getByTestId('group'));
    await waitFor(() => expect(moveItemsTo).toHaveBeenCalledTimes(1));
    expect(moveItemsTo).toHaveBeenCalledWith([expect.objectContaining({ id: 'a1' }), expect.objectContaining({ id: 'a2' })], 'g1');
  });

  it('takes another group but never moves itself into itself', () => {
    useDragStore.getState().start([makeItem({ id: 'g2', type: 'folder', name: 'Norway' })]);
    render(<Group group={portugal} />);
    fire('dragOver', screen.getByTestId('group'));
    expect(screen.getByTestId('group')).toHaveAttribute('data-refused', 'false');

    useDragStore.getState().end();
    useDragStore.getState().start([portugal]);
    fire('dragOver', screen.getByTestId('group'));
    expect(screen.getByTestId('group')).toHaveAttribute('data-refused', 'true');
  });

  it('refuses photos, with no request', () => {
    useDragStore.getState().start([photo('p1')]);
    render(
      <>
        <Group group={portugal} />
        <DropHint />
      </>,
    );
    fire('dragOver', screen.getByTestId('group'));
    expect(screen.getByTestId('group')).toHaveAttribute('data-refused', 'true');
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('This item cannot hold that');

    fire('drop', screen.getByTestId('group'));
    expect(moveItemsTo).not.toHaveBeenCalled();
    expect(useDragStore.getState().items).toEqual([]);
  });
});

describe('the "make an album" tile', () => {
  it('hands dropped photos to the callback and ends the drag', () => {
    const onPhotos = vi.fn();
    useDragStore.getState().start([photo('p1'), photo('p2')]);
    render(
      <>
        <Tile onPhotos={onPhotos} />
        <DropHint />
      </>,
    );
    fire('dragOver', screen.getByTestId('tile'));
    expect(screen.getByTestId('drop-hint')).toHaveTextContent('Make an album of 2 photos');

    fire('drop', screen.getByTestId('tile'));
    expect(onPhotos).toHaveBeenCalledWith([expect.objectContaining({ id: 'p1' }), expect.objectContaining({ id: 'p2' })]);
    expect(useDragStore.getState().items).toEqual([]);
  });

  it('refuses a document and calls nothing', () => {
    const onPhotos = vi.fn();
    useDragStore.getState().start([photo('p1'), makeItem({ id: 'd', type: 'file', mime: 'application/pdf' })]);
    render(<Tile onPhotos={onPhotos} />);
    fire('dragOver', screen.getByTestId('tile'));
    expect(screen.getByTestId('tile')).toHaveAttribute('data-refused', 'true');

    fire('drop', screen.getByTestId('tile'));
    expect(onPhotos).not.toHaveBeenCalled();
  });
});
