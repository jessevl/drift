/**
 * @file EmptyView.test.tsx
 * @description Tests that an empty folder offers Upload files next to its create action, and that filters replace both with Clear filters.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { emptyStateFor } from './emptyStates';
import { EmptyView } from './EmptyView';

describe('EmptyView', () => {
  it('offers New page and Upload files in an empty folder', () => {
    const onUpload = vi.fn();
    const onCreate = vi.fn();
    render(<EmptyView filtered={false} state={emptyStateFor({ index: '' })} onCreate={onCreate} onClearFilters={vi.fn()} onUpload={onUpload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Upload files' }));
    expect(onUpload).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'New page' }));
    expect(onCreate).toHaveBeenCalledWith('page');
  });

  it('offers only Clear filters when filters hide everything', () => {
    render(<EmptyView filtered state={emptyStateFor({ index: '' })} onCreate={vi.fn()} onClearFilters={vi.fn()} onUpload={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload files' })).toBeNull();
  });
});
