/**
 * @file preload.ts
 * @description Warms what the next Quick Look steps need: the neighbours' large thumbnails go into the browser cache, and the lookup of a file's content hash and its token happens ahead, so stepping to a neighbour shows it at once.
 * Used by: QuickLook.
 */
import { buildSource, loadFileContent } from '@/items/preview/useFileSource';
import { hasBlob } from '@/items/registry';
import { preloadThumbnails } from '@/items/children/useThumbUrl';
import type { Item } from '@/items/types';
import { preloadPdf } from './pdfPreload';
import { isFresh, useThumbTokenStore } from '@/stores/thumbTokenStore';

/** How many items on each side are prepared. */
const REACH = 2;
/** How long a press must last before it is taken for the start of an open. */
const PRESS_MS = 40;

export function preloadNeighbours(items: readonly Item[], index: number): void {
  const near = [...items.slice(Math.max(0, index - REACH), index), ...items.slice(index + 1, index + 1 + REACH)];
  preloadThumbnails(near, 'l');
  if (near.some((item) => /\.pdf$/i.test(item.name))) preloadPdf();
  warmHeavyViewers(near);
  for (const item of near) {
    if (!hasBlob(item.type)) continue;
    loadFileContent(item).then(
      (content) => {
        useThumbTokenStore.getState().request(content.sha);
        if (/^image\/(jpeg|png|webp)$/.test(content.mime ?? '')) warmLarge(item, content);
      },
      () => undefined,
    );
  }
}

/** The code of the heavy viewers (Word documents, 3D models) loads while the neighbour is still a tile, so stepping to one only has to parse the file. */
function warmHeavyViewers(near: readonly Item[]): void {
  if (near.some((item) => /\.docx$/i.test(item.name))) void import('docx-preview').catch(() => undefined);
  if (near.some((item) => /\.(stl|3mf)$/i.test(item.name))) void import('@/items/preview/viewers/modelScene').catch(() => undefined);
}

const warmed = new Set<string>();
const held = new Map<string, HTMLImageElement>();
let pressTimer: ReturnType<typeof setTimeout> | undefined;

/** A press on a photo starts what opening it needs (its content lookup, token and the 1600 px rendition) a few ms in, so a tap that ends in an open has a head start; a scroll that takes the finger away cancels it. */
export function warmOnPress(item: Item): void {
  clearTimeout(pressTimer);
  if (!hasBlob(item.type)) return;
  pressTimer = setTimeout(() => {
    loadFileContent(item).then(
      (content) => {
        useThumbTokenStore.getState().request(content.sha);
        if (/^image\/(jpeg|png|webp)$/.test(content.mime ?? '')) warmLarge(item, content);
      },
      () => undefined,
    );
  }, PRESS_MS);
}

export function cancelWarmOnPress(): void {
  clearTimeout(pressTimer);
}

/** Loads and decodes the 1600 px rendition the viewer will show for this photo (its blob URL, the one the viewer asks for), as soon as its token is there. */
function warmLarge(item: Item, content: Parameters<typeof buildSource>[0]): void {
  const store = useThumbTokenStore;
  const start = (): boolean => {
    const entry = store.getState().tokens[content.sha];
    if (!isFresh(entry)) return false;
    const url = buildSource(content, entry.token, item.thumbs).variantUrl('l');
    if (url && !warmed.has(url)) {
      // Once per rendition: a step re-prepares the same neighbours, and a repeat is only work.
      warmed.add(url);
      if (warmed.size > 60) warmed.delete(warmed.values().next().value ?? '');
      const image = new Image();
      image.decoding = 'async';
      image.src = url;
      // Held, so the decoded pixels stay in the browser's cache until the viewer asks for the same URL (a dropped Image can take them along).
      held.set(url, image);
      if (held.size > 12) held.delete(held.keys().next().value ?? '');
      image.decode().catch(() => undefined);
    }
    return true;
  };
  if (start()) return;
  const stop = store.subscribe(() => start() && stop());
  setTimeout(stop, 10_000);
}
