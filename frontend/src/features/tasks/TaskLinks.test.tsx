/**
 * @file TaskLinks.test.tsx
 * @description Tests a task's Links: the pure add/remove edits, rows that open the item or show the stored name dimmed, removing a link, and adding one through the picker.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { addLinkedItem, removeLinkedItem } from './linkedItemEdits';
import type { LinkedItem } from './types';

vi.mock('@frameer/shell/AppLink', () => ({ AppLink: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@/items/ItemPicker', () => ({
  ItemPicker: ({ onPick, onClose }: { onPick: (item: unknown) => void; onClose: () => void }) => (
    <button
      type="button"
      onClick={() => {
        onPick({ id: 'f1', type: 'file', name: 'Receipt.pdf' });
        onClose();
      }}
    >
      pick receipt
    </button>
  ),
}));

const { TaskLinks } = await import('./TaskLinks');
const { useItemsStore } = await import('@/stores/itemsStore');

describe('taskLinks edits', () => {
  const links: LinkedItem[] = [{ type: 'page', id: 'a', title: 'A' }];

  it('adds an item once, of any type, and removes by id', () => {
    const added = addLinkedItem(links, { id: 'f1', type: 'file', name: 'Receipt.pdf' });
    expect(added).toEqual([...links, { type: 'file', id: 'f1', title: 'Receipt.pdf' }]);
    expect(addLinkedItem(added, { id: 'f1', type: 'file', name: 'Receipt.pdf' })).toEqual(added);
    expect(removeLinkedItem(added, 'a')).toEqual([{ type: 'file', id: 'f1', title: 'Receipt.pdf' }]);
  });
});

describe('TaskLinks', () => {
  beforeEach(() => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'a', name: 'Plan.dpage' })]);
  });

  it('shows a link that opens the item, and a missing item dimmed with its stored name', () => {
    render(
      <TaskLinks
        links={[
          { type: 'page', id: 'a', title: 'Old' },
          { type: 'file', id: 'gone', title: 'Lost.pdf' },
        ]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('link', { name: /Plan/ })).toHaveAttribute('href', expect.stringContaining('/i/a'));
    expect(screen.getByText('Lost.pdf')).toBeInTheDocument();
    expect(screen.getByTitle(/not on this device/)).toBeInTheDocument();
  });

  it('removes a link', () => {
    const onChange = vi.fn();
    render(<TaskLinks links={[{ type: 'page', id: 'a', title: 'Plan.dpage' }]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove link to Plan.dpage' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('adds a link through the picker, including to a file', () => {
    const onChange = vi.fn();
    render(<TaskLinks links={undefined} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    fireEvent.click(screen.getByRole('button', { name: 'pick receipt' }));
    expect(onChange).toHaveBeenCalledWith([{ type: 'file', id: 'f1', title: 'Receipt.pdf' }]);
    expect(screen.queryByRole('button', { name: 'pick receipt' })).toBeNull();
  });

  it('shows the record a task was made from and opens it', () => {
    render(<TaskLinks links={[{ type: 'row', id: 'r1', base: 'b1', title: 'Launch › Venue' }]} onChange={vi.fn()} />);
    expect(screen.getByTestId('task-from-row')).toHaveTextContent('From Launch › Venue');
    expect(screen.getByTestId('task-from-row')).toHaveAttribute('href', '/i/b1?row=r1');
  });
});
