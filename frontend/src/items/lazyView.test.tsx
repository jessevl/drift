/**
 * @file lazyView.test.tsx
 * @description Tests that a preloaded lazy view renders at once, with no Suspense fallback, and that an unloaded one still suspends.
 * Used by: Vitest.
 */
import { Suspense } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { lazyView } from './lazyView';

const View = ({ name }: { name: string }) => <p>view {name}</p>;

describe('lazyView', () => {
  it('shows the view in the first render once preloaded', async () => {
    const Lazy = lazyView(() => Promise.resolve({ default: View }));
    await Lazy.preload();
    render(
      <Suspense fallback={<p>Opening…</p>}>
        <Lazy name="list" />
      </Suspense>,
    );
    expect(screen.getByText('view list')).toBeTruthy();
    expect(screen.queryByText('Opening…')).toBeNull();
  });

  it('suspends like lazy before it is preloaded', async () => {
    const Lazy = lazyView(() => Promise.resolve({ default: View }));
    render(
      <Suspense fallback={<p>Opening…</p>}>
        <Lazy name="page" />
      </Suspense>,
    );
    expect(screen.getByText('Opening…')).toBeTruthy();
    expect(await screen.findByText('view page')).toBeTruthy();
  });
});
