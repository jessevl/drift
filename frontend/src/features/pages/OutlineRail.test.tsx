/**
 * @file OutlineRail.test.tsx
 * @description Tests the outline rail: the headings of the open page with the first as current, a click scrolling to the heading's block, an empty outline, and the "Linked from" list.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOutlineStore } from '@/editor/outline/outlineStore';
import { makeItem } from '@/test-utils/items';
import { Backlinks, Outline } from './OutlineRail';

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  document.body.innerHTML = '';
  useOutlineStore.setState({ itemId: null, entries: [] });
});

describe('Outline', () => {
  it('lists the headings of its page and marks the first as the current section', () => {
    render(<Outline itemId="p" />);
    act(() =>
      useOutlineStore.getState().publish('p', [
        { blockId: 'a', level: 1, text: 'Budget' },
        { blockId: 'b', level: 2, text: 'Payments' },
      ]),
    );
    expect(screen.getByRole('button', { name: 'Budget' })).toHaveAttribute('aria-current', 'location');
    expect(screen.getByRole('button', { name: 'Payments' })).not.toHaveAttribute('aria-current');
  });

  it('scrolls to the heading block when clicked', () => {
    const block = document.createElement('div');
    block.setAttribute('data-yoopta-block-id', 'b');
    document.body.append(block);
    render(<Outline itemId="p" />);
    act(() => useOutlineStore.getState().publish('p', [{ blockId: 'b', level: 2, text: 'Payments' }]));
    fireEvent.click(screen.getByRole('button', { name: 'Payments' }));
    expect(block.scrollIntoView).toHaveBeenCalled();
  });

  it('ignores the outline of another page and says where headings appear', () => {
    render(<Outline itemId="other" />);
    act(() => useOutlineStore.getState().publish('p', [{ blockId: 'a', level: 1, text: 'Budget' }]));
    expect(screen.queryByRole('button', { name: 'Budget' })).toBeNull();
    expect(screen.getByText('Headings show up here.')).toBeInTheDocument();
  });
});

describe('Backlinks', () => {
  it('shows nothing while loading or without links', () => {
    const { container, rerender } = render(<Backlinks links={null} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Backlinks links={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('links to each page that links here', () => {
    render(<Backlinks links={[makeItem({ id: 'r', type: 'page', name: 'Renovation plan.dpage' })]} />);
    expect(screen.getByRole('link', { name: /Renovation plan/ })).toHaveAttribute('href', '/i/r');
  });
});
