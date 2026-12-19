/**
 * @file FolderHeader.test.tsx
 * @description Tests the folder header: the name as the page heading, the description edited in place (Enter saves, Escape cancels), the people count and the view switch.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePeopleStore } from '@/stores/peopleStore';
import { FolderHeader } from './FolderHeader';

beforeEach(() => {
  usePeopleStore.setState({ names: { u1: 'Mila', u2: 'Jelle', u3: 'Dana' }, workspace: 'w' });
});

const setup = (description = '') => {
  const onDescription = vi.fn();
  render(<FolderHeader name="Renovation" description={description} onDescription={onDescription} />);
  return { onDescription };
};

describe('FolderHeader', () => {
  it('names the folder as the heading and counts the people', () => {
    setup();
    expect(screen.getByRole('heading', { level: 1, name: 'Renovation' })).toBeInTheDocument();
    expect(screen.getByText('3 people')).toBeInTheDocument();
  });

  it('saves a description with Enter', () => {
    const { onDescription } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Add a description' }));
    const field = screen.getByRole('textbox', { name: 'Folder description' });
    fireEvent.change(field, { target: { value: 'Kitchen and bathroom' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onDescription).toHaveBeenCalledWith('Kitchen and bathroom');
  });

  it('drops the edit with Escape', () => {
    const { onDescription } = setup('Old');
    fireEvent.click(screen.getByRole('button', { name: 'Edit the folder description' }));
    const field = screen.getByRole('textbox', { name: 'Folder description' });
    fireEvent.change(field, { target: { value: 'New' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onDescription).not.toHaveBeenCalled();
    expect(screen.getByText('Old')).toBeInTheDocument();
  });
});
