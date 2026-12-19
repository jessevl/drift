/**
 * @file preloadableLazy.test.tsx
 * @description Tests the preloadable lazy component: before its code is loaded it suspends like `lazy`; once preloaded it renders in the same commit, with no fallback (React holds a revealed fallback for 300 ms).
 * Used by: Vitest.
 */
import { Suspense } from 'react';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { preloadableLazy } from './preloadableLazy';

function Hello({ name }: { name: string }) {
  return <p>Hello {name}</p>;
}

describe('preloadableLazy', () => {
  it('renders at once, without the fallback, once preloaded', async () => {
    const load = vi.fn(async () => Hello);
    const View = preloadableLazy(load);
    await View.preload();
    render(
      <Suspense fallback={<p>Opening…</p>}>
        <View name="Ines" />
      </Suspense>,
    );
    expect(screen.queryByText('Opening…')).toBeNull();
    expect(screen.getByText('Hello Ines')).toBeInTheDocument();
    await View.preload();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('suspends like lazy when it was not preloaded, then shows the component', async () => {
    const View = preloadableLazy(async () => Hello);
    render(
      <Suspense fallback={<p>Opening…</p>}>
        <View name="Sam" />
      </Suspense>,
    );
    expect(screen.getByText('Opening…')).toBeInTheDocument();
    await act(async () => {
      await View.preload();
    });
    expect(await screen.findByText('Hello Sam')).toBeInTheDocument();
  });

  it('tries again after a failed load', async () => {
    const load = vi.fn<() => Promise<typeof Hello>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(Hello);
    const View = preloadableLazy(load);
    await expect(View.preload()).rejects.toThrow('offline');
    await View.preload();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
