/**
 * @file PageTitle.test.tsx
 * @description Tests the page's single title: it maps to the file name (extension kept off the text, `.dpages` once the page has subpages), editing it renames the file, Enter and ArrowDown move into the body, the icon is drawn bare, and the draft name is published while typing.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useDraftNameStore } from '@/stores/draftNameStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useRenameStore } from '@/stores/renameStore';
import { holdTitleKeys } from '@/lib/titleKeyHold';
import { FOCUS_BODY_EVENT } from '@/editor/focusBodyEvent';
import { PageTitle } from './PageTitle';
import { titleToFileName } from './titleFileName';

const page = makeItem({ id: 'pg', type: 'page', name: 'Budget.dpage' });

beforeEach(() => useItemMenuStore.getState().close());
afterEach(() => vi.restoreAllMocks());

describe('titleToFileName', () => {
  it('adds the page extension to the typed text and drops one the user typed', () => {
    expect(titleToFileName('Budget 2027')).toBe('Budget 2027.dpage');
    expect(titleToFileName('  Notes.dpage ')).toBe('Notes.dpage');
  });

  it('refuses an empty title', () => {
    expect(titleToFileName('   ')).toBeNull();
  });
});

describe('PageTitle', () => {
  it('shows the name without its extension, and none beside it', () => {
    render(<PageTitle item={page} subpages={false} hasCover={false} />);
    expect(screen.getByRole('textbox', { name: 'Page title' })).toHaveValue('Budget');
    expect(screen.queryByTestId('title-extension')).toBeNull();
  });

  it('shows no extension once the page has subpages', () => {
    render(<PageTitle item={page} subpages hasCover={false} />);
    expect(screen.queryByTestId('title-extension')).toBeNull();
  });

  it('takes the keys typed while a new page opened: they name it, in order, and the focus is in the title', () => {
    holdTitleKeys();
    for (const key of 'Quotes draft') document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    render(<PageTitle item={page} subpages={false} hasCover={false} />);
    act(() => useRenameStore.getState().start('pg', 'stage'));
    const field = screen.getByRole('textbox', { name: 'Page title' });
    expect(field).toHaveFocus();
    expect(field).toHaveValue('Quotes draft');
    expect(useDraftNameStore.getState().byId.pg).toBe('Quotes draft.dpage');
  });

  it('moves on into the body on Enter and on ArrowDown, not on Shift+ArrowDown', () => {
    const told = vi.fn();
    document.addEventListener(FOCUS_BODY_EVENT, told);
    render(<PageTitle item={page} subpages={false} hasCover={false} />);
    const title = screen.getByLabelText('Page title');
    fireEvent.keyDown(title, { key: 'ArrowDown', shiftKey: true });
    expect(told).not.toHaveBeenCalled();
    fireEvent.keyDown(title, { key: 'ArrowDown' });
    fireEvent.keyDown(title, { key: 'Enter' });
    expect(told).toHaveBeenCalledTimes(2);
    document.removeEventListener(FOCUS_BODY_EVENT, told);
  });

  it('renames the file when the title is edited and left', () => {
    const rename = vi.fn().mockResolvedValue(undefined);
    useItemsStore.setState({ renameItem: rename });
    render(<PageTitle item={page} subpages={false} hasCover={false} />);
    const field = screen.getByRole('textbox', { name: 'Page title' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'Budget 2027' } });
    fireEvent.blur(field);
    expect(rename).toHaveBeenCalledWith('pg', 'Budget 2027.dpage');
  });

  it('draws the page line icon when there is no icon, and the icon bare (no card) in the item hue when there is one', () => {
    const { rerender, container } = render(<PageTitle item={page} subpages={false} hasCover={false} />);
    expect(screen.getByRole('button', { name: 'Add icon and color' })).toBeInTheDocument();
    expect(container.querySelector('[data-line="pages"]')).not.toBeNull();
    rerender(<PageTitle item={{ ...page, icon: 'Sprout', color: 'green' }} subpages={false} hasCover />);
    expect(screen.getByRole('button', { name: 'Change icon and color' })).toBeInTheDocument();
    expect(container.querySelector('[data-glyph]')).toBeNull();
  });

  it('has no Add icon or Add cover controls above the title: they live in the page menu', () => {
    render(<PageTitle item={page} subpages={false} hasCover={false} />);
    expect(screen.queryByRole('button', { name: 'Add cover' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add icon' })).toBeNull();
  });

  it('opens the icon picker from the icon button', () => {
    render(<PageTitle item={page} subpages={false} hasCover={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add icon and color' }));
    expect(useItemMenuStore.getState().overlay?.kind).toBe('color');
  });

  it('publishes the draft name while typing and clears it when saved', () => {
    useItemsStore.setState({ renameItem: vi.fn().mockResolvedValue(undefined) });
    render(<PageTitle item={page} subpages={false} hasCover={false} />);
    const field = screen.getByRole('textbox', { name: 'Page title' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'Budget 20' } });
    expect(useDraftNameStore.getState().byId.pg).toBe('Budget 20.dpage');
    fireEvent.blur(field);
    expect(useDraftNameStore.getState().byId.pg).toBeUndefined();
  });
});
