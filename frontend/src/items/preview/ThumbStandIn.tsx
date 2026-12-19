/**
 * @file ThumbStandIn.tsx
 * @description The photo's own thumbnail, fitted to the space a viewer will fill, shown while Quick Look waits for the sharp picture: the small one the tile already loaded at once, the larger one fading in over it. Fitted like the picture itself (object-contain, the same frame and padding), so the swap does not move anything.
 * Used by: FileViewer (while the file's source resolves), ZoomableImage (while the picture decodes).
 */
import { useState } from 'react';
import { useThumbUrl } from '@/items/children/useThumbUrl';
import type { Item } from '@/items/types';

const FRAME = 'absolute inset-0 m-auto box-border max-h-full max-w-full select-none rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] object-contain p-2';

export function ThumbStandIn({ item, style }: { item: Pick<Item, 'type' | 'thumbs'>; style?: React.CSSProperties }) {
  const small = useThumbUrl(item, 's');
  const large = useThumbUrl(item, 'm');
  const [largeReady, setLargeReady] = useState(false);
  if (!small && !large) return null;
  return (
    <div aria-hidden="true" data-testid="thumb-stand-in" className="pointer-events-none absolute inset-0">
      {small ? <img src={small} alt="" draggable={false} className={FRAME} style={style} /> : null}
      {large ? (
        <img
          src={large}
          alt=""
          draggable={false}
          onLoad={() => setLargeReady(true)}
          className={`${FRAME} transition-opacity duration-[var(--dur-quick)] ${largeReady ? 'opacity-100' : 'opacity-0'}`}
          style={style}
        />
      ) : null}
    </div>
  );
}
