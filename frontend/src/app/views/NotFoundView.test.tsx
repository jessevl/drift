/**
 * @file NotFoundView.test.tsx
 * @description Tests the page an unknown address shows: the empty state with one way back, Photos for a Photos address and Drive otherwise.
 * Used by: Vitest.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@frameer/shell/AppLink', () => ({ AppLink: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

const { NotFoundView } = await import('./NotFoundView');

afterEach(() => {
  cleanup();
  window.history.pushState({}, '', '/');
});

describe('NotFoundView', () => {
  it('leads back to Photos from a Photos address', () => {
    window.history.pushState({}, '', '/drive/photos/videos');
    render(<NotFoundView />);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Photos' })).toHaveAttribute('href', '/drive/photos');
  });

  it('leads back to Drive from any other address', () => {
    window.history.pushState({}, '', '/nowhere');
    render(<NotFoundView />);
    expect(screen.getByRole('link', { name: 'Back to Drive' })).toHaveAttribute('href', '/drive');
  });
});
