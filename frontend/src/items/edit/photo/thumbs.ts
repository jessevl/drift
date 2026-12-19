/**
 * @file thumbs.ts
 * @description Small renders of the open photo with other recipes (every look, every preset), as data URLs, made on the CPU reference renderer from a little copy of the proxy, a moment after the photo opens so the first frame is not held up. A thumbnail is made again only when its recipe changes.
 * Used by: the Looks tool (looks and presets).
 */
import { useEffect, useRef, useState } from 'react';
import { analysisImage, computeMaps, type LinearImage } from './engine/analysis';
import { renderCpu, type Rgba8 } from './engine/cpuRender';
import { frameOf } from './engine/geometry';
import { paramsOf } from './engine/params';
import type { Recipe } from './engine/recipe';
import { pixelsOf, proxySize, type PhotoSession } from './session';

export interface ThumbEntry {
  id: string;
  recipe: Recipe;
}

/** The small copy of a session's proxy and its analysis, made once per session and width. */
const smalls = new WeakMap<PhotoSession, Map<number, { image: Rgba8; analysis: LinearImage }>>();

function smallCopy(session: PhotoSession, width: number) {
  let bySize = smalls.get(session);
  if (!bySize) smalls.set(session, (bySize = new Map()));
  const hit = bySize.get(width);
  if (hit) return hit;
  const { proxy } = session;
  const [tw, th] = proxySize(proxy.w, proxy.h, width * width * (proxy.h / proxy.w));
  const canvas = Object.assign(document.createElement('canvas'), { width: proxy.w, height: proxy.h });
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(proxy.data), proxy.w, proxy.h), 0, 0);
  const image = pixelsOf(canvas, tw, th);
  // The full-size scratch canvas is not needed after the read: release its pixels now, not at the next collection.
  canvas.width = canvas.height = 0;
  const made = { image, analysis: analysisImage(image.data, image.w, image.h, session.space) };
  bySize.set(width, made);
  return made;
}

/** Thumbnails by entry id; entries whose recipe is unchanged keep theirs. */
export function useRecipeThumbs(session: PhotoSession | null, entries: ThumbEntry[], width: number): Record<string, string> {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const made = useRef(new Map<string, { recipe: string; url: string }>());
  const signature = JSON.stringify(entries.map((e) => [e.id, e.recipe]));
  const madeFor = useRef<PhotoSession | null>(null);
  useEffect(() => {
    if (!session) return undefined;
    const timer = window.setTimeout(() => {
      // Thumbnails belong to one photo, and only the entries still listed keep theirs.
      if (madeFor.current !== session) made.current.clear();
      madeFor.current = session;
      const listed = new Set(entries.map((e) => e.id));
      for (const id of made.current.keys()) if (!listed.has(id)) made.current.delete(id);
      const { image, analysis } = smallCopy(session, width);
      const target = Object.assign(document.createElement('canvas'), { width: image.w, height: image.h });
      const ctx = target.getContext('2d', { colorSpace: session.space });
      const urls: Record<string, string> = {};
      for (const entry of entries) {
        const recipe = JSON.stringify(entry.recipe);
        const kept = made.current.get(entry.id);
        if (kept?.recipe === recipe) {
          urls[entry.id] = kept.url;
          continue;
        }
        const P = paramsOf(entry.recipe, session.seed, session.space);
        const pixels = renderCpu(image, frameOf(entry.recipe.geometry, image.w, image.h), computeMaps(analysis, P), P);
        ctx?.putImageData(new ImageData(pixels, image.w, image.h, { colorSpace: session.space }), 0, 0);
        urls[entry.id] = target.toDataURL('image/jpeg', 0.85);
        made.current.set(entry.id, { recipe, url: urls[entry.id] ?? '' });
      }
      target.width = target.height = 0;
      setThumbs(urls);
    }, 0);
    return () => window.clearTimeout(timer);
    // The signature stands for the entries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, signature, width]);
  return thumbs;
}
