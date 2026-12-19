/**
 * @file QuickLookTitle.test.tsx
 * @description The Quick Look title keeps the extension when the name is cut: the name part truncates, the extension is its own non-shrinking part, and the whole name is the tooltip.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { QuickLookTitle } from './QuickLookTitle';

describe('QuickLookTitle', () => {
  it('splits an uploaded file into a truncating name and a fixed extension', () => {
    const { container } = render(<QuickLookTitle name="Car insurance policy 2026.pdf" type="file" />);
    const parts = container.querySelectorAll('span > span');
    expect(parts[0]).toHaveTextContent('Car insurance policy 2026');
    expect(parts[0]).toHaveClass('truncate');
    expect(parts[1]).toHaveTextContent('.pdf');
    expect(parts[1]).toHaveClass('flex-none');
    expect(container.firstElementChild).toHaveAttribute('title', 'Car insurance policy 2026.pdf');
  });

  it('shows a name without an extension whole', () => {
    render(<QuickLookTitle name="README" type="file" />);
    expect(screen.getByText('README')).toBeInTheDocument();
  });
});
