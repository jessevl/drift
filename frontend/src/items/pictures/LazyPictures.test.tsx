/**
 * @file LazyPictures.test.tsx
 * @description A clay picture whose chunk cannot be downloaded (offline before the service worker has it) draws nothing in its box instead of throwing to the nearest error boundary: the pictures are decoration, and one failed download took the whole Tasks view down to the router's error screen.
 */
import { Component, Suspense, type ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EmptyPicture } from './LazyPictures';

vi.mock('./Pictures', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <p>crashed</p> : this.props.children;
  }
}

describe('LazyPictures', () => {
  it('draws nothing, and throws nothing, when the pictures chunk fails to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <Boundary>
        <Suspense fallback={<p>loading</p>}>
          <p>the view</p>
          <EmptyPicture scene="tasks" />
        </Suspense>
      </Boundary>,
    );
    // The box's own Suspense shows the view at once; wait until the picture's download has failed and React has rendered the outcome.
    await act(async () => {
      await import('./Pictures').catch(() => undefined);
    });
    expect(screen.queryByText('crashed')).toBeNull();
    expect(screen.getByText('the view')).toBeTruthy();
  });
});
