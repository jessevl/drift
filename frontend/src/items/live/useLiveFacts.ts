/**
 * @file useLiveFacts.ts
 * @description Whether a photo plays (a live or motion photo) and whether its video is inside the file. Photos listings carry the facts; an item from a Drive listing does not, so for an image without them the full viewer asks once per version: `meta` and `mediaGroup`, then, for an Apple pair, whether its video member exists.
 * Used by: useLivePlayback (the full viewer's LIVE control).
 */
import { useEffect, useState } from 'react';
import { fetchLiveFacts } from '@/api/mediaGroupApi';
import type { Item } from '@/items/types';
import { hasEmbeddedMotion, isLivePhoto } from './liveFacts';
import { videoPartOf } from './useLiveClip';

export interface LiveFacts {
  live: boolean;
  embedded: boolean;
}

const asked = new Map<string, Promise<LiveFacts>>();

function lookUp(item: Item): Promise<LiveFacts> {
  const key = `${item.id}:${item.currentVersion}`;
  let pending = asked.get(key);
  if (!pending) {
    pending = fetchLiveFacts(item.id).then(async (facts) => {
      if (hasEmbeddedMotion(facts)) return { live: true, embedded: true };
      if (!(facts.mediaGroup ?? '').startsWith('live:')) return { live: false, embedded: false };
      return { live: (await videoPartOf(item)) !== null, embedded: false };
    });
    asked.set(key, pending);
    pending.catch(() => asked.delete(key));
  }
  return pending;
}

/** The listing knows when it carried `meta` or a media group. */
const listed = (item: Item) => (typeof item.meta === 'object' && item.meta !== null) || item.mediaGroup !== undefined;

export function useLiveFacts(item: Item, enabled: boolean): LiveFacts {
  const known = listed(item);
  const wanted = enabled && !known && item.mime.startsWith('image/');
  const [fetched, setFetched] = useState<{ key: string; facts: LiveFacts } | null>(null);
  const key = `${item.id}:${item.currentVersion}`;
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    lookUp(item).then(
      (facts) => live && setFetched({ key, facts }),
      () => undefined,
    );
    return () => {
      live = false;
    };
    // The key stands for the item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wanted]);
  if (!enabled) return { live: false, embedded: false };
  if (known) return { live: isLivePhoto(item), embedded: hasEmbeddedMotion(item) };
  return fetched?.key === key ? fetched.facts : { live: false, embedded: false };
}
