/**
 * @file SlideMoveButtons.test.tsx
 * @description Tests the phone slide-move buttons against a stand-in for BetterOffice's strip (an `aside` of thumbnails and the button column after it): they appear in the column, send Alt+Arrow to the current thumbnail, and are disabled at the ends of the deck.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SlideMoveButtons } from './SlideMoveButtons';

function Strip({ current, count = 3 }: { current: number; count?: number }) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root}>
      <aside aria-label="Slides">
        {Array.from({ length: count }, (_, i) => (
          <button key={i} type="button" data-slide-id={`s${i}`} aria-current={i === current ? 'page' : undefined}>
            {i + 1}
          </button>
        ))}
      </aside>
      <div data-testid="column">
        <button type="button">Add slide</button>
      </div>
      <SlideMoveButtons rootRef={root} />
    </div>
  );
}

beforeEach(() => {
  // jsdom lays nothing out and has no scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(cleanup);

describe('SlideMoveButtons', () => {
  it('renders into the strip column and sends the strip its reorder keys', () => {
    render(<Strip current={1} />);
    const later = screen.getByRole('button', { name: 'Move slide later' });
    expect(screen.getByTestId('column').contains(later)).toBe(true);
    const keys: string[] = [];
    screen.getByText('2').addEventListener('keydown', (event) => keys.push(`${event.altKey ? 'Alt+' : ''}${event.key}`));
    fireEvent.click(later);
    fireEvent.click(screen.getByRole('button', { name: 'Move slide earlier' }));
    expect(keys).toEqual(['Alt+ArrowDown', 'Alt+ArrowUp']);
  });

  it('disables moving past either end and follows the current slide', async () => {
    const { rerender } = render(<Strip current={0} />);
    expect(screen.getByRole('button', { name: 'Move slide earlier' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Move slide later' })).toHaveProperty('disabled', false);
    rerender(<Strip current={2} />);
    // The buttons follow `aria-current` through a mutation observer.
    await act(async () => Promise.resolve());
    expect(screen.getByRole('button', { name: 'Move slide earlier' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('button', { name: 'Move slide later' })).toHaveProperty('disabled', true);
  });
});
