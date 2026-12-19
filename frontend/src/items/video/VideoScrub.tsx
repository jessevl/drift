/**
 * @file VideoScrub.tsx
 * @description Hover scrubbing of a video tile: `VideoScrub` shows the frame there with a thin progress line and the time under the pointer. With a strip (`meta.strip`) it is one image slid with background-position and cropped like the poster (cover, so the frame keeps its shape), so a move costs no request and no decode; without one it seeks a `preload="metadata"` video, throttled to about 8 seeks a second, created only while scrubbing and dropped on leave. Nothing is loaded before the pointer arrives, and reduced motion turns scrubbing off.
 * Used by: PhotoTile, VisualMode (the pointer side is useVideoScrub.ts).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFileSource } from '@/items/preview/useFileSource';
import type { Item } from '@/items/types';
import { clock, frameIndex, framePosition, stripOf, timeAt, type Size } from './stripModel';

/** The fallback video is asked for a new frame at most this often. */
const SEEK_INTERVAL_MS = 125;

/** The frame under the pointer, drawn over the tile. Mount it only while `fraction` is not null. */
export function VideoScrub({ item, fraction }: { item: Item; fraction: number }) {
  const state = useFileSource(item);
  const strip = stripOf(item.meta);
  const duration = strip?.duration ?? (typeof (item.meta as { duration?: unknown } | null)?.duration === 'number' ? (item.meta as { duration: number }).duration : 0);
  const source = state.status === 'ready' ? state.source : null;
  const time = duration > 0 ? timeAt(fraction, duration, strip?.frames) : null;
  return (
    <div aria-hidden="true" data-testid="video-scrub" className="pointer-events-none absolute inset-0 bg-black">
      {source && strip ? (
        <StripFrame url={`${source.url}&v=strip`} sha={source.sha} index={frameIndex(fraction, strip.frames)} frames={strip.frames} />
      ) : source && duration > 0 ? (
        <SeekFrame url={source.url} time={timeAt(fraction, duration)} />
      ) : null}
      <span className="absolute inset-x-0 bottom-0 h-[3px] bg-white/30">
        <span className="block h-full bg-[var(--coral)]" style={{ width: `${fraction * 100}%` }} />
      </span>
      {time !== null ? (
        <span className="absolute left-1/2 top-2 -translate-x-1/2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white">{clock(time)}</span>
      ) : null}
    </div>
  );
}

/** The pixel size of each strip seen this session, so a second hover places the frame at once. */
const stripSizes = new Map<string, Size>();

/** One frame of the strip, covering the tile like the poster does. Hidden until the sprite's size is known. */
function StripFrame({ url, sha, index, frames }: { url: string; sha: string; index: number; frames: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [tile, setTile] = useState<Size | null>(null);
  const [image, setImage] = useState<Size | null>(() => stripSizes.get(sha) ?? null);
  useLayoutEffect(() => {
    const rect = box.current?.getBoundingClientRect();
    if (rect) setTile({ width: rect.width, height: rect.height });
  }, []);
  useEffect(() => {
    if (image) return undefined;
    let live = true;
    const probe = new Image();
    probe.onload = () => {
      const size = { width: probe.naturalWidth, height: probe.naturalHeight };
      stripSizes.set(sha, size);
      if (live) setImage(size);
    };
    probe.src = url;
    return () => {
      live = false;
    };
  }, [image, url, sha]);
  const ready = tile && image && tile.width > 0 && image.width > 0;
  return (
    <div
      ref={box}
      data-testid="scrub-strip"
      className="h-full w-full bg-no-repeat"
      style={ready ? { backgroundImage: `url("${url}")`, ...framePosition(index, frames, image, tile) } : undefined}
    />
  );
}

/** The fallback while there is no strip: a metadata-only video, seeked at most about 8 times a second. */
function SeekFrame({ url, time }: { url: string; time: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const last = useRef(0);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    const apply = () => {
      last.current = Date.now();
      pending.current = null;
      if (node.readyState >= 1) node.currentTime = time;
    };
    const wait = SEEK_INTERVAL_MS - (Date.now() - last.current);
    if (pending.current) clearTimeout(pending.current);
    if (wait <= 0) apply();
    else pending.current = setTimeout(apply, wait);
    return () => {
      if (pending.current) clearTimeout(pending.current);
    };
  }, [time]);
  useEffect(() => {
    const node = video.current;
    return () => {
      // Dropped on leave: the element is released so no decoder or buffer stays behind.
      if (node) {
        node.removeAttribute('src');
        node.load();
      }
    };
  }, []);
  return <video ref={video} src={url} muted playsInline preload="metadata" className="h-full w-full object-cover" />;
}
