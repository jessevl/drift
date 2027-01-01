/**
 * @file Thumb.tsx
 * @description A file's thumbnail with its placeholder: the blurred ThumbHash paints at once, then the `s` or `m` image (lazy, decoded off the main thread) fades in over it and stays while its access token is renewed. Renders nothing when the item has no thumbnail.
 *
 * Used by: tiles and cards, the Photos view.
 */
import { memo, useState, type ReactNode } from 'react';
import type { ThumbSize } from '@/items/registry';
import type { Item } from '@/items/types';
import { thumbHashDataUrl } from '@/lib/thumbhash';
import { useThumbUrl } from './useThumbUrl';

interface ThumbProps {
  item: Pick<Item, 'type' | 'thumbs' | 'thumbHash'>;
  size: ThumbSize;
  /** Called when the image fails to load, so the caller can show the glyph instead. */
  onFail?: () => void;
  /** Shown (centred) until the image is ready, and for good when it fails or has no thumbnail, so a tile is never blank. The ThumbHash placeholder, when there is one, covers it. */
  fallback?: ReactNode;
}

export const Thumb = memo(function Thumb({ item, size, onFail, fallback }: ThumbProps) {
  const url = useThumbUrl(item, size);
  const placeholder = thumbHashDataUrl(item.thumbHash);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // The picture is the same whatever token it was asked for with, so a new token does not hide it.
  const picture = url ? url.replace(/&t=.*$/, '') : null;
  const ready = picture !== null && loaded === picture;
  const broken = url !== null && failed === url;

  return (
    <>
      {fallback && !ready ? <div data-testid="thumb-fallback" className="absolute inset-0 flex items-center justify-center">{fallback}</div> : null}
      {placeholder && !broken ? (
        <img src={placeholder} alt="" aria-hidden="true" draggable={false} data-testid="thumb-placeholder" className="absolute inset-0 h-full w-full object-cover" />
      ) : null}
      {url && !broken ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          data-testid="thumb"
          data-ready={ready}
          onLoad={() => setLoaded(picture)}
          onError={() => {
            setFailed(url);
            onFail?.();
          }}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-150 ${ready ? 'opacity-100' : 'opacity-0'}`}
        />
      ) : null}
    </>
  );
});
