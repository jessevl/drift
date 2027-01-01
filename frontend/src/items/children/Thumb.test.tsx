/**
 * @file Thumb.test.tsx
 * @description Tests the thumbnail: the ThumbHash placeholder paints at once, the lazy async image waits for its token and fades in when loaded, items without a thumbnail render nothing, and size choice and preloading.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const fetchBlobTokens = vi.fn();
vi.mock('@/api/blobsApi', () => ({ fetchBlobTokens: (...args: unknown[]) => fetchBlobTokens(...args) }));

const { Thumb } = await import('./Thumb');
const { hasThumb, thumbSizeForWidth } = await import('./thumbSizes');
const { preloadThumbnails } = await import('./useThumbUrl');
const { useThumbTokenStore } = await import('@/stores/thumbTokenStore');

const SOLID = btoa(String.fromCharCode(...(Array.from('27088205000c4bb9768781f7b800000000004b9b878770c897'.match(/../g) ?? []).map((h) => parseInt(h, 16)))));
const photo = makeItem({ id: 'p', type: 'file', name: 'a.jpg', mime: 'image/jpeg', thumbs: { s: 'aa11', m: 'bb22' }, thumbHash: SOLID });

beforeEach(() => {
  fetchBlobTokens.mockReset();
  fetchBlobTokens.mockImplementation(async (hashes: string[]) => Object.fromEntries(hashes.map((h) => [h, `tok-${h}`])));
  useThumbTokenStore.setState({ tokens: {} });
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ putImageData: vi.fn() })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/png;base64,PLACEHOLDER');
  globalThis.ImageData = class {
    constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
  } as unknown as typeof ImageData;
});

describe('Thumb', () => {
  it('shows the blurred placeholder at once, then the lazy image once it has a token and has loaded', async () => {
    render(<Thumb item={photo} size="s" />);
    expect(screen.getByTestId('thumb-placeholder')).toHaveAttribute('src', 'data:image/png;base64,PLACEHOLDER');
    const image = await screen.findByTestId('thumb');
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(image).toHaveAttribute('decoding', 'async');
    expect(image).toHaveAttribute('src', '/api/blobs/aa11?v=s&t=tok-aa11');
    expect(image).toHaveAttribute('data-ready', 'false');
    fireEvent.load(image);
    await waitFor(() => expect(image).toHaveAttribute('data-ready', 'true'));
  });

  it('asks for the token of a whole page of thumbnails in one call', async () => {
    render(
      <>
        {['a1', 'b2', 'c3'].map((id) => (
          <Thumb key={id} item={{ ...photo, thumbs: { s: `${id}0${id}`.replace(/[^a-f0-9]/g, 'e') } }} size="s" />
        ))}
      </>,
    );
    await waitFor(() => expect(screen.getAllByTestId('thumb')).toHaveLength(3));
    expect(fetchBlobTokens).toHaveBeenCalledTimes(1);
    expect(fetchBlobTokens.mock.calls[0]?.[0]).toHaveLength(3);
  });

  it('keeps showing the picture while its token is renewed', async () => {
    render(<Thumb item={photo} size="s" />);
    const image = await screen.findByTestId('thumb');
    fireEvent.load(image);
    await waitFor(() => expect(image).toHaveAttribute('data-ready', 'true'));
    act(() => useThumbTokenStore.setState({ tokens: { aa11: { token: 'renewed', at: Date.now() } } }));
    expect(image).toHaveAttribute('src', '/api/blobs/aa11?v=s&t=renewed');
    expect(image).toHaveAttribute('data-ready', 'true');
  });

  it('reports a failed image so the caller can show the glyph', async () => {
    const onFail = vi.fn();
    render(<Thumb item={photo} size="m" onFail={onFail} />);
    fireEvent.error(await screen.findByTestId('thumb'));
    expect(onFail).toHaveBeenCalled();
    expect(screen.queryByTestId('thumb')).toBeNull();
  });

  it('shows the fallback until the image is ready, and again when it fails', async () => {
    const bare = { ...photo, thumbHash: '' };
    render(<Thumb item={bare} size="m" fallback={<span>glass icon</span>} />);
    expect(screen.getByTestId('thumb-fallback')).toHaveTextContent('glass icon');
    const image = await screen.findByTestId('thumb');
    expect(screen.getByTestId('thumb-fallback')).toBeInTheDocument();
    fireEvent.error(image);
    expect(screen.getByTestId('thumb-fallback')).toBeInTheDocument();
    expect(screen.queryByTestId('thumb')).toBeNull();
  });

  it('drops the fallback once the image has loaded', async () => {
    render(<Thumb item={{ ...photo, thumbHash: '' }} size="m" fallback={<span>glass icon</span>} />);
    fireEvent.load(await screen.findByTestId('thumb'));
    expect(screen.queryByTestId('thumb-fallback')).toBeNull();
  });
});

describe('helpers', () => {
  it('tells whether an item has a thumbnail', () => {
    expect(hasThumb(photo)).toBe(true);
    expect(hasThumb({ thumbs: null })).toBe(false);
    expect(hasThumb({ thumbs: {} })).toBe(false);
  });

  it('picks the small size while it is sharp enough, else the medium one', () => {
    expect(thumbSizeForWidth(120)).toBe('s');
    expect(thumbSizeForWidth(400)).toBe('m');
  });

  it('preloads the image of items whose token is known and asks for the others', async () => {
    const images: string[] = [];
    const RealImage = globalThis.Image;
    globalThis.Image = class {
      decoding = '';
      set src(value: string) {
        images.push(value);
      }
    } as unknown as typeof Image;
    try {
      useThumbTokenStore.setState({ tokens: { aa11: { token: 'tok', at: Date.now() } } });
      act(() => preloadThumbnails([photo, { ...photo, thumbs: { s: 'cc33' } }], 's'));
      expect(images).toEqual(['/api/blobs/aa11?v=s&t=tok']);
      await waitFor(() => expect(fetchBlobTokens).toHaveBeenCalledWith(['cc33']));
    } finally {
      globalThis.Image = RealImage;
    }
  });
});
