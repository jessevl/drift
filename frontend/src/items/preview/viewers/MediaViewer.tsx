/**
 * @file MediaViewer.tsx
 * @description Video in the browser's own player (audio has its own viewer). The file streams with Range requests and only its metadata loads up front; the server never transcodes. Adds playback speed, picture-in-picture where the browser has it, and keys (Space or K, J and L for 10 s, arrows for 5 s, F, M). A codec the browser cannot play shows "Can't play this format" with Download. The first time a signed-in person opens a video that has no thumbnail, a frame at 10% is drawn in the browser and sent to the server as its poster (`useClientPoster`).
 * Used by: the preview registry.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { PictureInPicture2 } from '@/items/icons/lucide';
import type { ViewerProps } from '../registry';
import { mediaErrorReason } from './mediaError';
import { ViewerMessage } from './shared';
import { useClientPoster } from './useClientPoster';
import { Select } from '@frameer/components/ui';

const SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;


/** Whether the person asked for less motion: a video then waits to be played. */
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function MediaViewer(props: ViewerProps) {
  const { item, source, mode } = props;
  // Tied to the URL that failed: a new one (a renewed token) gets a fresh try instead of keeping the error.
  // With the browser's own reason, so "Can't play" can be told apart: a codec, a decoder that gave up, or the network.
  const [failure, setFailure] = useState<{ url: string; reason: string } | null>(null);
  const failed = failure?.url === source.url;
  const fail = (media: HTMLMediaElement | null = video.current) => setFailure({ url: source.url, reason: mediaErrorReason(media?.error ?? null) });
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const host = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const compact = mode === 'compact';
  useClientPoster(item, source, 'video');

  // The browser can reject the source before React has attached its `error` handler, so the element is also asked directly.
  useEffect(() => {
    const media = host.current?.querySelector<HTMLMediaElement>('video');
    if (!media || failed) return;
    const url = source.url;
    const check = () => media.error && setFailure({ url, reason: mediaErrorReason(media.error) });
    media.addEventListener('error', check);
    const timers = [setTimeout(check, 500), setTimeout(check, 3000)];
    return () => {
      media.removeEventListener('error', check);
      timers.forEach(clearTimeout);
    };
  }, [failed, source.url]);

  const skip = (seconds: number) => {
    const el = video.current;
    if (el && Number.isFinite(el.duration)) el.currentTime = Math.min(Math.max(0, el.currentTime + seconds), el.duration);
  };
  const toggle = () => {
    const el = video.current;
    // play() also rejects when a pause interrupts it or autoplay is refused; only an unplayable source is a failure.
    if (el) void (el.paused ? el.play().catch((error: unknown) => error instanceof DOMException && error.name === 'NotSupportedError' && fail()) : el.pause());
  };
  const onKey = (event: KeyboardEvent) => {
    const el = video.current;
    const tag = (event.target as HTMLElement).tagName;
    if (!el || tag === 'BUTTON' || tag === 'SELECT' || event.ctrlKey || event.metaKey || event.altKey) return;
    const actions: Record<string, () => void> = {
      ' ': toggle,
      k: toggle,
      j: () => skip(-10),
      l: () => skip(10),
      ArrowLeft: () => skip(-5),
      ArrowRight: () => skip(5),
      m: () => (el.muted = !el.muted),
      f: () => void (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()),
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      action();
    }
  };
  const changeSpeed = (next: (typeof SPEEDS)[number]) => {
    setSpeed(next);
    if (video.current) video.current.playbackRate = next;
  };

  if (failed)
    return (
      <ViewerMessage source={source}>
        Can’t play this format in the browser.
        {failure.reason ? (
          <span data-testid="viewer-media-reason" className="mt-1 block break-words text-xs">
            {failure.reason}
          </span>
        ) : null}
      </ViewerMessage>
    );
  const canPip = typeof document !== 'undefined' && document.pictureInPictureEnabled === true;
  return (
    <div ref={host} onKeyDown={onKey} className={compact ? 'w-full' : 'flex h-full w-full flex-col items-center justify-center gap-2'} data-testid="viewer-video">
      <video
        ref={video}
        src={source.url}
        controls
        preload={compact ? 'metadata' : 'auto'}
        // A video opened in Quick Look starts muted, like Photos elsewhere; the controls unmute it. Not with reduced motion.
        autoPlay={!compact && !reducedMotion()}
        muted={!compact && !reducedMotion()}
        playsInline
        onError={(event) => fail(event.currentTarget)}
        data-testid="viewer-media"
        aria-label={item.name}
        className={compact ? 'max-h-[220px] w-full rounded-[13px] bg-black' : 'min-h-0 max-h-full max-w-full flex-1 rounded-[6px] bg-black'}
      />
      {compact ? null : (
        <div className="flex flex-none items-center gap-2 text-[13px] text-white">
          <label className="flex items-center gap-2">
            <span className="text-white/80">Speed</span>
            <Select
              value={speed}
              onChange={(v) => changeSpeed(SPEEDS.find((s) => s === Number(v)) ?? 1)}
              aria-label="Playback speed"
              className="h-8 rounded-full border border-white/25 bg-transparent px-2 text-white focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
            >
              {SPEEDS.map((s) => (
                <Select.Option key={s} value={s}>
                  {s}×
                </Select.Option>
              ))}
            </Select>
          </label>
          {canPip ? (
            <button
              type="button"
              aria-label="Picture in picture"
              onClick={() => void video.current?.requestPictureInPicture().catch(() => undefined)}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-white/25 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
            >
              <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
