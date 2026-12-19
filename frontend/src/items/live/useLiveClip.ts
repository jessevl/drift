/**
 * @file useLiveClip.ts
 * @description Where a live photo's clip is read from: the video part of an Apple live photo (found through the item's group, read like any file) or the video embedded in a Google or Samsung motion photo (GET /api/media/{id}/motion). The group is looked up once per photo.
 * Used by: the Photos tiles (LiveClip) and the full image viewer (Quick Look's LIVE control).
 */
import { useEffect, useState } from 'react';
import { fetchMediaGroup, motionUrl } from '@/api/mediaGroupApi';
import type { FileContent } from '@/api/previewApi';
import { buildSource, loadFileContent } from '@/items/preview/useFileSource';
import type { Item } from '@/items/types';
import { useBlobToken } from '@/stores/thumbTokenStore';
import { hasEmbeddedMotion } from './liveFacts';

/** Which file holds the video: the still itself (motion photo) or the live photo's video member. Looked up once per photo. */
const videoParts = new Map<string, Promise<Pick<Item, 'id' | 'currentVersion' | 'thumbs' | 'name'> | null>>();

export function videoPartOf(item: Pick<Item, 'id'>) {
  let pending = videoParts.get(item.id);
  if (!pending) {
    pending = fetchMediaGroup(item.id).then((group) => group.members.find((m) => m.mime.startsWith('video/')) ?? null);
    videoParts.set(item.id, pending);
    pending.catch(() => videoParts.delete(item.id));
  }
  return pending;
}

/** The URL of the clip, or null while it is being found (and always null when `enabled` is false). `embedded` says the video is inside the still (a motion photo). */
export function useLiveClipUrl(item: Item, enabled = true, embedded = hasEmbeddedMotion(item)): string | null {
  const [target, setTarget] = useState<FileContent | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    const source = embedded ? Promise.resolve(item) : videoPartOf(item);
    source
      .then((part) => (part ? loadFileContent(part) : null))
      .then((found) => live && found && setTarget(found))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [item, embedded, enabled]);
  const token = useBlobToken(target?.sha ?? null);
  if (!enabled || !target || !token) return null;
  if (embedded) return motionUrl(item.id, token);
  return buildSource(target, token, null).url;
}
