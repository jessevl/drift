/**
 * @file LivePhotoLayer.tsx
 * @description A live or motion photo in the full viewer: the LIVE control on the photo (click plays the clip once, press and hold plays it while held, Enter or Space toggles it), a sound toggle (muted by default), and the clip itself, laid over the still with the same zoom and pan, fading in on its first frame and out at its end so the still is never replaced by a black box. The clip plays once by itself when the photo opens, unless the person asked for reduced motion.
 * Used by: ImageViewer (full mode: Quick Look and the file view).
 */
import { useEffect, useRef, useState } from 'react';
import { LivePhoto } from '@/items/icons/LivePhotoIcon';
import { Volume2, VolumeX } from '@/items/icons/lucide';
import type { LivePlayback } from '@/items/live/useLivePlayback';

/** A press at least this long is a hold: the clip stops when it is let go. */
const HOLD_MS = 350;

/** The clip over the still, inset like the picture inside its frame. */
export function LiveVideo({ playback }: { playback: LivePlayback }) {
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState(false);
  const { url, playing, muted, setPlaying } = playback;
  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted]);
  useEffect(() => {
    const el = video.current;
    if (!el || !url) return;
    if (playing) {
      el.currentTime = 0;
      // Muted playback needs no gesture; with sound a browser may refuse it until the person has interacted with the page.
      const started = el.play() as Promise<void> | undefined;
      started?.catch(() => setPlaying(false));
    } else el.pause();
  }, [playing, url, setPlaying]);
  if (!url) return null;
  return (
    <video
      ref={video}
      src={url}
      muted
      playsInline
      preload={playing ? 'auto' : 'none'}
      aria-hidden="true"
      tabIndex={-1}
      data-testid="live-video"
      onPlaying={() => setShown(true)}
      onPause={() => setShown(false)}
      onEnded={() => setPlaying(false)}
      onError={() => setPlaying(false)}
      className={`pointer-events-none absolute inset-[9px] h-[calc(100%-18px)] w-[calc(100%-18px)] rounded-[6px] object-contain transition-opacity duration-200 motion-reduce:transition-none ${shown && playing ? 'opacity-100' : 'opacity-0'}`}
    />
  );
}

const CONTROL = 'flex h-8 items-center rounded-full bg-black/60 text-white outline-none backdrop-blur-sm hover:bg-black/75 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

/** LIVE and the sound toggle (the viewer pins them to the photo's top left). */
export function LiveControls({ playback }: { playback: LivePlayback }) {
  const { playing, setPlaying, muted, setMuted } = playback;
  const press = useRef<{ at: number; wasPlaying: boolean } | null>(null);
  const release = () => {
    const started = press.current;
    press.current = null;
    if (!started) return;
    // A hold stops at release; a click starts the clip (it plays to its end) or stops it if it was playing.
    if (performance.now() - started.at >= HOLD_MS || started.wasPlaying) setPlaying(false);
  };
  return (
    <div role="group" aria-label="Live Photo" className="flex items-center gap-1.5" data-testid="live-controls">
      <button
        type="button"
        aria-pressed={playing}
        aria-label="Play Live Photo"
        title="Click to play, or press and hold"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          press.current = { at: performance.now(), wasPlaying: playing };
          if (!playing) setPlaying(true);
        }}
        onPointerUp={release}
        onPointerLeave={() => press.current && performance.now() - press.current.at >= HOLD_MS && release()}
        onPointerCancel={release}
        // Pointer presses are handled above; a click without a pointer (Enter, Space) toggles.
        onClick={(event) => event.detail === 0 && setPlaying(!playing)}
        className={`${CONTROL} gap-1 pl-1.5 pr-2.5 text-[11.5px] font-semibold tracking-[0.04em] aria-pressed:bg-white aria-pressed:text-black`}
      >
        <LivePhoto className="h-[18px] w-[18px]" aria-hidden="true" />
        LIVE
      </button>
      <button type="button" aria-label={muted ? 'Turn sound on' : 'Turn sound off'} title={muted ? 'Sound off' : 'Sound on'} onClick={() => setMuted(!muted)} className={`${CONTROL} w-8 justify-center`}>
        {muted ? <VolumeX className="h-4 w-4" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
      </button>
    </div>
  );
}
