/**
 * @file preloadable.test.tsx
 * @description A preloaded component renders in the first pass, without a Suspense fallback; one that was not preloaded still loads through Suspense; a preload whose download fails (offline before the service worker has the chunks) settles quietly and a later preload tries again.
 */
import { Suspense } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { preloadable } from './preloadable';

const Hello = ({ name }: { name: string }) => <p>Hello {name}</p>;

describe('preloadable', () => {
  it('renders at once after preload()', async () => {
    const Lazy = preloadable(() => Promise.resolve(Hello));
    await Lazy.preload();
    render(
      <Suspense fallback={<p>loading</p>}>
        <Lazy name="Ines" />
      </Suspense>,
    );
    expect(screen.getByText('Hello Ines')).toBeTruthy();
    expect(screen.queryByText('loading')).toBeNull();
  });

  it('suspends and then renders when it was not preloaded', async () => {
    const Lazy = preloadable(() => Promise.resolve(Hello));
    render(
      <Suspense fallback={<p>loading</p>}>
        <Lazy name="Bram" />
      </Suspense>,
    );
    await waitFor(() => expect(screen.getByText('Hello Bram')).toBeTruthy());
  });

  describe('a download that fails', () => {
    const unhandled = vi.fn();
    afterEach(() => {
      process.off('unhandledRejection', unhandled);
      unhandled.mockReset();
    });

    it('leaves no unhandled rejection, and the next preload tries again', async () => {
      process.on('unhandledRejection', unhandled);
      const load = vi.fn<() => Promise<typeof Hello>>().mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module')).mockResolvedValue(Hello);
      const Lazy = preloadable(load);
      await expect(Lazy.preload()).resolves.toBeUndefined();
      // Unhandled rejections are reported after the microtask queue drains.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
      await Lazy.preload();
      expect(load).toHaveBeenCalledTimes(2);
      render(
        <Suspense fallback={<p>loading</p>}>
          <Lazy name="Femke" />
        </Suspense>,
      );
      expect(screen.getByText('Hello Femke')).toBeTruthy();
    });
  });
});
