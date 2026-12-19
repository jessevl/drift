/**
 * @file PageBody.test.tsx
 * @description Tests the read-only page body of the public page: text formatting, links that open safely, numbered lists, images, and embedded items as cards (named inside the share, anonymous outside).
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PageBody } from './PageBody';
import type { PageBlock } from './publicApi';

describe('PageBody', () => {
  it('renders headings, formatted text and external links that open in a new tab without a referrer', () => {
    const blocks: PageBlock[] = [
      { type: 'heading1', runs: [{ text: 'Plan' }] },
      { type: 'paragraph', runs: [{ text: 'bold', bold: true }, { text: ' and ' }, { text: 'a link', href: 'https://example.com' }] },
    ];
    render(<PageBody blocks={blocks} onOpen={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Plan' })).toBeInTheDocument();
    expect(screen.getByText('bold').tagName).toBe('STRONG');
    const link = screen.getByRole('link', { name: 'a link' });
    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('numbers a run of numbered blocks', () => {
    const blocks: PageBlock[] = [
      { type: 'numbered', runs: [{ text: 'one' }] },
      { type: 'numbered', runs: [{ text: 'two' }] },
      { type: 'paragraph', runs: [{ text: 'break' }] },
      { type: 'numbered', runs: [{ text: 'again' }] },
    ];
    render(<PageBody blocks={blocks} onOpen={vi.fn()} />);
    expect(screen.getAllByText(/^\d\.$/).map((node) => node.textContent)).toEqual(['1.', '2.', '1.']);
  });

  it('shows an embedded item inside the share as a card that opens it, and one outside as a card that names nothing', () => {
    const onOpen = vi.fn();
    const blocks: PageBlock[] = [
      { type: 'embed', embed: { id: 'in1', inShare: true, name: 'chart.png', type: 'file', mime: 'image/png', size: 2048 } },
      { type: 'embed', embed: { inShare: false } },
    ];
    render(<PageBody blocks={blocks} onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('page-embed'));
    expect(onOpen).toHaveBeenCalledWith('in1');
    expect(screen.getByTestId('page-embed-outside')).toHaveTextContent('An item that is not part of this share');
  });

  it('shows an image by its address and an empty page as a note', () => {
    const { rerender } = render(<PageBody blocks={[{ type: 'image', src: '/api/public/s/t/items/p/assets/abc', alt: 'A chart' }]} onOpen={vi.fn()} />);
    expect(screen.getByRole('img', { name: 'A chart' })).toHaveAttribute('src', '/api/public/s/t/items/p/assets/abc');
    rerender(<PageBody blocks={[]} onOpen={vi.fn()} />);
    expect(screen.getByText('This page is empty.')).toBeInTheDocument();
  });
});
