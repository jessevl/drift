/**
 * @file useSharperImage.test.ts
 * @description The sharper picture: needed only when the zoomed picture has fewer pixels than the screen shows, loaded once asked for, shown only after it has decoded (the variant stays until then and after a failure), and asked for once per picture.
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { needsSharper, useSharperImage, type SharperSource } from './useSharperImage';

describe('needsSharper', () => {
  it('asks for more pixels only past what the picture has', () => {
    expect(needsSharper(800, 1, 2, 1600)).toBe(false);
    expect(needsSharper(800, 1.5, 2, 1600)).toBe(true);
    expect(needsSharper(800, 2, 1, 1600)).toBe(false);
    expect(needsSharper(800, 3, 1, 0)).toBe(false);
  });
});

describe('useSharperImage', () => {
  let decode: () => Promise<void>;
  beforeEach(() => {
    decode = () => Promise.resolve();
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: () => decode() });
    URL.createObjectURL = vi.fn(() => 'blob:sharp');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps the variant until it is needed, then swaps in the decoded original', async () => {
    const load = vi.fn(() => Promise.resolve(new Blob(['x'])));
    const sharper: SharperSource = { key: 'a:v1', load };
    const { result, rerender } = renderHook(({ wanted }) => useSharperImage('/l.webp', sharper, wanted), { initialProps: { wanted: false } });
    expect(result.current).toBe('/l.webp');
    expect(load).not.toHaveBeenCalled();
    rerender({ wanted: true });
    await waitFor(() => expect(result.current).toBe('blob:sharp'));
    // Zooming back out keeps the sharper picture and asks for nothing more.
    rerender({ wanted: false });
    expect(result.current).toBe('blob:sharp');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps the variant when the original cannot be loaded', async () => {
    const load = vi.fn(() => Promise.reject(new Error('offline')));
    const { result } = renderHook(() => useSharperImage('/l.webp', { key: 'a:v1', load }, true));
    await act(async () => {
      await Promise.resolve();
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current).toBe('/l.webp');
  });

  it('does nothing without a sharper source', () => {
    const { result } = renderHook(() => useSharperImage('/x.jpg', null, true));
    expect(result.current).toBe('/x.jpg');
  });
});
