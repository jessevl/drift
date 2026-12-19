/**
 * @file stripBackfill.ts
 * @description Makes the missing pieces of a video's tile lazily: the first time a client shows a video tile without a scrub strip it queues the work, which runs when the browser is idle, one video at a time, never with data saver on or while offline. A video without any poster gets its poster first (the server cannot decode video; the poster also feeds the Same photo and Similar hashes). Tiles that scroll away before their turn leave the queue, and a video that failed this session is not tried again.
 * Used by: PhotoTile, VisualMode (through useVideoStripBackfill).
 */
import { putThumbnail, putVideoStrip } from '@/api/itemsApi';
import { pb } from '@/api/client';
import { hasThumb } from '@/items/children/thumbSizes';
import { loadFileContent, buildSource } from '@/items/preview/useFileSource';
import { captureFrame } from '@/items/preview/viewers/useClientPoster';
import type { Item } from '@/items/types';
import { isFresh, useThumbTokenStore } from '@/stores/thumbTokenStore';
import { captureStrip } from './captureStrip';
import { stripOf } from './stripModel';

/** The longest the waiting list grows: a fast scroll through a huge library keeps the newest tiles only. */
const MAX_WAITING = 40;

const waiting = new Map<string, Item>();
const finished = new Set<string>();
let busy = false;
let scheduled = false;
let abort: AbortController | null = null;

type IdleWindow = { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number };

function whenIdle(run: () => void): void {
  const w = globalThis as IdleWindow;
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 5000 });
  else setTimeout(run, 400);
}

function allowed(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return pb.authStore.isValid && navigator.onLine !== false && !connection?.saveData;
}

async function tokenFor(sha: string): Promise<string | null> {
  const store = useThumbTokenStore.getState();
  store.request(sha);
  for (let i = 0; i < 20; i++) {
    const known = useThumbTokenStore.getState().tokens[sha];
    if (isFresh(known)) return known.token;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

async function work(item: Item, signal: AbortSignal): Promise<void> {
  const content = await loadFileContent(item);
  const token = await tokenFor(content.sha);
  if (!token || signal.aborted) return;
  const url = buildSource(content, token, item.thumbs).url;
  if (!hasThumb(item) && Object.keys(content.thumbs).length === 0) {
    const poster = await captureFrame(url, 0.1, signal);
    if (poster && !signal.aborted) await putThumbnail(item.id, poster);
  }
  if (signal.aborted || stripOf(item.meta)) return;
  const strip = await captureStrip(url, signal);
  if (strip && !signal.aborted) await putVideoStrip(item.id, strip.blob, strip.frames, strip.duration);
}

function pump(): void {
  if (busy || scheduled || waiting.size === 0) return;
  scheduled = true;
  whenIdle(() => {
    scheduled = false;
    const next = waiting.entries().next();
    if (next.done || !allowed()) return;
    const [id, item] = next.value;
    waiting.delete(id);
    busy = true;
    abort = new AbortController();
    work(item, abort.signal)
      .catch(() => undefined)
      .finally(() => {
        busy = false;
        abort = null;
        finished.add(id);
        pump();
      });
  });
}

/** Asks for a video's strip (and poster) to be made when idle. Returns the function that withdraws the request. */
export function queueVideoStrip(item: Item): () => void {
  if (finished.has(item.id) || stripOf(item.meta) || !item.mime.startsWith('video/') || waiting.has(item.id)) return () => undefined;
  if (waiting.size >= MAX_WAITING) {
    const oldest = waiting.keys().next().value;
    if (oldest !== undefined) waiting.delete(oldest);
  }
  waiting.set(item.id, item);
  pump();
  return () => {
    waiting.delete(item.id);
  };
}

/** Test hook: forgets all state. */
export function resetStripBackfill(): void {
  abort?.abort();
  waiting.clear();
  finished.clear();
  busy = false;
  scheduled = false;
}
