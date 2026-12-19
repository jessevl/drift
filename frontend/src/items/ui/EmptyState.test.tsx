/**
 * @file EmptyState.test.tsx
 * @description Tests the shared empty state: every picture renders hidden from screen readers, the sentence, title and action show, and the test id lands on the wrapper.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, type EmptyKind } from '@frameer/components/ui/EmptyState';

const KINDS: EmptyKind[] = ['folder', 'search', 'trash', 'pages', 'photos', 'favorites', 'shared', 'recent', 'starred', 'activity', 'clear', 'tasks', 'whiteboards', 'bases'];

describe('EmptyState', () => {
  afterEach(() => vi.useRealTimers());

  it.each(KINDS)('draws the %s picture without exposing it to screen readers', (kind) => {
    const { container } = render(<EmptyState kind={kind} testId="e">Nothing here.</EmptyState>);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg?.querySelectorAll('path, circle, rect').length).toBeGreaterThan(1);
    expect(screen.getByTestId('e')).toHaveAttribute('data-empty-kind', kind);
  });

  it('shows the title, the sentence and the action', () => {
    render(
      <EmptyState kind="clear" title="Clear for today" action={<button type="button">Plan tomorrow</button>}>
        6 done.
      </EmptyState>,
    );
    expect(screen.getByText('Clear for today')).toBeInTheDocument();
    expect(screen.getByText('6 done.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plan tomorrow' })).toBeInTheDocument();
  });

  it('leaves the title out when there is none', () => {
    const { container } = render(<EmptyState kind="folder">Empty.</EmptyState>);
    expect(container.querySelectorAll('p')).toHaveLength(1);
  });

  it('draws the compact size for a column or pane, with the section picture over its shadow', () => {
    const { container } = render(
      <EmptyState kind="tasks" size="compact" testId="c" title="Nothing here">
        Drag a task here
      </EmptyState>,
    );
    expect(screen.getByTestId('c')).toHaveAttribute('data-empty-size', 'compact');
    expect(container.querySelector('.empty-shadow')).not.toBeNull();
    expect(container.querySelector('.empty-accent')).not.toBeNull();
  });

  it('draws the panel size as a centred stack with the section picture', () => {
    const { container } = render(
      <EmptyState kind="tasks" size="panel" testId="p" title="Select a task">
        Choose one.
      </EmptyState>,
    );
    expect(screen.getByTestId('p')).toHaveAttribute('data-empty-size', 'panel');
    expect(screen.getByTestId('p').className).toContain('flex-col');
    expect(container.querySelector('.empty-shadow')).not.toBeNull();
  });

  it('is the full size by default', () => {
    render(<EmptyState kind="folder" testId="f">Empty.</EmptyState>);
    expect(screen.getByTestId('f')).toHaveAttribute('data-empty-size', 'full');
  });

  it('replays its motion when the pointer returns after the three cycles, not before', () => {
    vi.useFakeTimers();
    const { container } = render(<EmptyState kind="folder" testId="r">Empty.</EmptyState>);
    const first = container.querySelector('svg');
    fireEvent.pointerEnter(screen.getByTestId('r'));
    expect(container.querySelector('svg')).toBe(first);
    vi.advanceTimersByTime(16000);
    fireEvent.pointerEnter(screen.getByTestId('r'));
    const second = container.querySelector('svg');
    expect(second).not.toBe(first);
    fireEvent.focus(screen.getByTestId('r'));
    expect(container.querySelector('svg')).toBe(second);
  });
});
