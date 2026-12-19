/**
 * @file PageSkeleton.test.tsx
 * @description The page skeleton shows the remembered title and the editor's quiet lines, and has no editable field to steal focus.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageSkeleton } from './PageSkeleton';

describe('PageSkeleton', () => {
  it('shows the name as the title with a loading status in the editor place', () => {
    render(<PageSkeleton name="Weekly plan" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Weekly plan');
    expect(screen.getByRole('status', { name: 'Loading the page' })).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('draws the same frame without a name', () => {
    render(<PageSkeleton />);
    expect(screen.getByTestId('page-skeleton')).toBeTruthy();
  });
});
