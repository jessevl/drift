/**
 * @file rowParts.test.tsx
 * @description Tests the richer table row's pieces: the people of an item, the Modified text with who changed it, the hover actions (star, share, more) and the inline thumbnail falling back to the glyph.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { usePeopleStore } from '@/stores/peopleStore';
import { peopleOf } from './rowPeople';
import { ModifiedText, PeopleCell, RowActions, RowThumb } from './rowParts';

beforeEach(() => {
  usePeopleStore.setState({ names: { u1: 'Mila', u2: 'Jelle' }, workspace: 'w' });
});

describe('peopleOf', () => {
  it('lists the creator, then the last editor when it is someone else', () => {
    expect(peopleOf({ createdBy: 'u1', lastEditedBy: 'u2', updatedBy: '' })).toEqual(['u1', 'u2']);
    expect(peopleOf({ createdBy: 'u1', lastEditedBy: 'u1', updatedBy: '' })).toEqual(['u1']);
    expect(peopleOf({ createdBy: '', lastEditedBy: '', updatedBy: '' })).toEqual([]);
  });
});

describe('PeopleCell', () => {
  it('shows an avatar per person, named for assistive technology', () => {
    render(<PeopleCell item={makeItem({ id: 'a', createdBy: 'u1', lastEditedBy: 'u2' })} />);
    expect(screen.getByRole('img', { name: 'Mila' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Jelle' })).toBeInTheDocument();
  });
});

describe('ModifiedText', () => {
  it('reads "who · when" and falls back to the time alone', () => {
    const now = Date.parse('2026-10-20T12:00:00Z');
    const { rerender } = render(<ModifiedText item={makeItem({ id: 'a', updated: '2026-10-20T11:48:00Z', lastEditedBy: 'u1' })} now={now} />);
    expect(screen.getByTestId('item-time')).toHaveTextContent(/^Mila · /);
    rerender(<ModifiedText item={makeItem({ id: 'a', updated: '2026-10-20T11:48:00Z', lastEditedBy: '', updatedBy: '' })} now={now} />);
    expect(screen.getByTestId('item-time').textContent).not.toContain('·');
  });
});

describe('RowActions', () => {
  it('stars, shares and opens the menu without selecting the row', () => {
    const onStar = vi.fn();
    const onShare = vi.fn();
    const onMenu = vi.fn();
    const onRow = vi.fn();
    const item = makeItem({ id: 'a', name: 'Plan.pdf' });
    render(
      <div onClick={onRow}>
        <RowActions item={item} starred={false} onStar={onStar} onShare={onShare} onMenu={onMenu} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Star Plan.pdf' }));
    fireEvent.click(screen.getByRole('button', { name: 'Share Plan.pdf' }));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Plan.pdf' }));
    expect(onStar).toHaveBeenCalledOnce();
    expect(onShare).toHaveBeenCalledOnce();
    expect(onMenu).toHaveBeenCalledOnce();
    expect(onRow).not.toHaveBeenCalled();
  });

  it('offers to unstar a starred item', () => {
    render(<RowActions item={makeItem({ id: 'a', name: 'Plan.pdf' })} starred onStar={vi.fn()} onShare={vi.fn()} onMenu={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Unstar Plan.pdf' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('RowThumb', () => {
  it('shows the glyph for an item without a thumbnail', () => {
    render(<RowThumb item={makeItem({ id: 'a', type: 'file', name: 'a.txt', thumbs: null })} />);
    expect(screen.queryByTestId('row-thumb')).toBeNull();
  });

  it('shows the thumbnail box for media', () => {
    render(<RowThumb item={makeItem({ id: 'a', type: 'file', name: 'a.jpg', mime: 'image/jpeg', thumbs: { s: 'abc' } })} />);
    expect(screen.getByTestId('row-thumb')).toBeInTheDocument();
  });
});
