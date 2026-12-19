/**
 * @file InfoName.test.tsx
 * @description The side panel's name renames the item in place: a click turns it into the field with the base name selected, Enter saves the new name with the extension kept, Escape leaves it as it was; system folders keep their names.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const operations = vi.hoisted(() => ({ renameItem: vi.fn(async () => true) }));
vi.mock('@/items/actions/operations', () => operations);

const { InfoName } = await import('./InfoName');
const { useRenameStore } = await import('@/stores/renameStore');

beforeEach(() => {
  operations.renameItem.mockClear();
  useRenameStore.setState({ renamingId: null, surface: 'stage' });
});

describe('InfoName', () => {
  it('renames on a click, keeping the extension', () => {
    const item = makeItem({ id: 'x', type: 'file', name: 'Budget.xlsx' });
    render(<InfoName item={item} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Budget.xlsx' }));
    const field = screen.getByRole('textbox', { name: 'Rename Budget.xlsx' });
    expect(field).toHaveValue('Budget');
    fireEvent.change(field, { target: { value: 'Kitchen budget' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(operations.renameItem).toHaveBeenCalledWith(item, 'Kitchen budget.xlsx');
    expect(useRenameStore.getState().renamingId).toBeNull();
  });

  it('leaves the name on Escape, and only its own surface shows the field', () => {
    const item = makeItem({ id: 'x', type: 'file', name: 'Budget.xlsx' });
    render(<InfoName item={item} />);
    // A rename started in the breadcrumb is not this panel's.
    useRenameStore.getState().start('x', 'header');
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Budget.xlsx' }));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(operations.renameItem).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Rename Budget.xlsx' })).toBeInTheDocument();
  });

  it('keeps a system folder’s name as plain text', () => {
    render(<InfoName item={makeItem({ id: 's', type: 'folder', name: 'Pages', system: 'pages' })} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Pages')).toBeInTheDocument();
  });
});
