/**
 * @file PhoneListHead.test.tsx
 * @description Tests the head of a phone's listing: the count (of how many, while a type is picked), the View button's words and the sheet's layout, sort, folders-first, type and filter choices, and the description, shown only when there is one.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ViewSettings } from '@/items/types';
import { resolveViewSettings } from '@/items/viewSettings';
import { PhoneListHead } from './PhoneListHead';

const COUNTS = { all: 9, folder: 4, page: 2, file: 3, tasks: 0, whiteboard: 0, base: 0, smart: 0, album: 0 };

const setup = (settings: ViewSettings = {}, props: Partial<React.ComponentProps<typeof PhoneListHead>> = {}) => {
  const onChange = vi.fn();
  render(<PhoneListHead name="Drive" items={[]} view={resolveViewSettings({ pageFolder: false }, settings)} onChange={onChange} counts={COUNTS} shown={9} {...props} />);
  return onChange;
};
const openSheet = () => {
  fireEvent.click(screen.getByTestId('phone-view'));
  return within(screen.getByRole('dialog', { name: 'View options' }));
};
const count = () => screen.getByTestId('phone-list-count').textContent;

describe('PhoneListHead', () => {
  it('heads the page for screen readers, counts the items and says how they are sorted', () => {
    setup({ sort: { by: 'updated', dir: 'desc' } });
    expect(screen.getByRole('heading', { level: 1, name: 'Drive' })).toBeInTheDocument();
    expect(count()).toBe('9 items');
    expect(screen.getByRole('button', { name: 'View options: Modified, Newest first' })).toHaveTextContent('Modified');
    expect(screen.queryByRole('button', { name: /description/ })).toBeNull();
  });

  it('names a filter that is on, and counts out of how many', () => {
    setup({ filters: { tab: 'file' } });
    expect(count()).toBe('3 of 9 items');
    expect(screen.getByRole('button', { name: 'View options: Files' })).toBeInTheDocument();
  });

  it('counts several filters, and says how many rows show until the counts arrive', () => {
    setup({ filters: { tab: 'file', tags: ['work'] } }, { counts: null, shown: 1 });
    expect(count()).toBe('1 item');
    expect(screen.getByTestId('phone-view')).toHaveTextContent('2 filters');
  });

  it('switches the layout and the sort; the current field turns around', () => {
    const onChange = setup({ sort: { by: 'name', dir: 'asc' } });
    const sheet = openSheet();
    fireEvent.click(sheet.getByRole('radio', { name: 'Grid' }));
    expect(onChange).toHaveBeenLastCalledWith({ mode: 'grid' });
    const sort = within(sheet.getByRole('group', { name: 'Sort by' }));
    fireEvent.click(sort.getByRole('button', { name: 'Name A to Z' }));
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'name', dir: 'desc' } });
    fireEvent.click(sort.getByRole('button', { name: 'Modified' }));
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'updated', dir: 'desc' } });
    fireEvent.click(sort.getByRole('switch', { name: 'Folders first' }));
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'name', dir: 'asc', foldersFirst: false } });
  });

  it('offers the types that are here, and keeps the other filters when one is picked', () => {
    const onChange = setup({ filters: { tags: ['work'] } });
    const show = within(openSheet().getByRole('group', { name: 'Show' }));
    expect(show.getAllByRole('button').map((chip) => chip.textContent)).toEqual(['All 9', 'Folders 4', 'Pages 2', 'Files 3']);
    expect(show.queryByRole('button', { name: /Bases/ })).toBeNull();
    fireEvent.click(show.getByRole('button', { name: /Pages/ }));
    expect(onChange).toHaveBeenLastCalledWith({ filters: { tags: ['work'], tab: 'page' } });
  });

  it('explains the Visual layout instead of offering a sort it ignores', () => {
    setup({ mode: 'visual', sort: { by: 'size', dir: 'desc' } });
    expect(screen.getByTestId('phone-view')).toHaveTextContent('Modified');
    expect(openSheet().getByText('Visual always shows the newest first.')).toBeInTheDocument();
  });

  it('shows a description that exists, to edit in place', () => {
    const onChange = setup({ description: 'Kitchen' });
    fireEvent.click(screen.getByRole('button', { name: 'Edit the folder description' }));
    const field = screen.getByRole('textbox', { name: 'Folder description' });
    fireEvent.change(field, { target: { value: 'Bathroom' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith({ description: 'Bathroom' });
  });
});
