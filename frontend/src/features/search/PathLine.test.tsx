/**
 * @file PathLine.test.tsx
 * @description Tests that a result's path splits into its first part, middle folders and last folder (the middle shrinks first), keeps the whole path as the tooltip and reads in order.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PathLine } from './PathLine';

describe('PathLine', () => {
  it('shows the first part, the middle and the last folder, the full path as the title', () => {
    render(<PathLine path="Harbour Hotel / Spa wing / Roof terrace / Contracts" />);
    const line = screen.getByTestId('row-path');
    expect(line).toHaveAttribute('title', 'Harbour Hotel / Spa wing / Roof terrace / Contracts');
    expect(screen.getByTestId('row-path-first')).toHaveTextContent('Harbour Hotel');
    expect(screen.getByTestId('row-path-middle')).toHaveTextContent('Spa wing / Roof terrace');
    expect(screen.getByTestId('row-path-last')).toHaveTextContent('Contracts');
    expect(line).toHaveTextContent('Harbour Hotel / Spa wing / Roof terrace / Contracts');
  });

  it('lets the middle shrink before the ends', () => {
    render(<PathLine path="Household / 2026 / Insurance" />);
    expect(screen.getByTestId('row-path-middle')).toHaveStyle({ flexShrink: '1000' });
    expect(screen.getByTestId('row-path-last')).not.toHaveStyle({ flexShrink: '1000' });
  });

  it('has no middle for two parts and nothing after a single part', () => {
    const { unmount } = render(<PathLine path="Household / Insurance" />);
    expect(screen.queryByTestId('row-path-middle')).toBeNull();
    expect(screen.getByTestId('row-path')).toHaveTextContent('Household / Insurance');
    unmount();
    render(<PathLine path="Drive" />);
    expect(screen.queryByTestId('row-path-last')).toBeNull();
  });
});
