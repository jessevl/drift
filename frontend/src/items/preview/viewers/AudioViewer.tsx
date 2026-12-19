/**
 * @file AudioViewer.tsx
 * @description Music and recordings: cover art (the server's thumbnail made from the tags), title, artist, album and year (read by the extract job, from `GET /api/items/{id}/audio-info`), and a Drift-styled player over the native `<audio>` element: play and pause, a seek bar drawn as a waveform (peaks decoded in the browser for files under 30 MB, a plain bar otherwise), speed, and keyboard (Space, arrows, M). A codec the browser cannot play shows "Can't play this format" with Download.
 * Used by: the preview registry; the public share page (without tags, which need a sign-in).
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Music, Pause, Play } from '@/items/icons/lucide';
import { fetchAudioInfo, type AudioInfo } from '@/api/previewApi';
import type { ViewerProps } from '../registry';
import { computePeaks, formatClock, WAVEFORM_MAX_BYTES } from './audioPeaks';
import { ViewerMessage } from './shared';

const SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;
const BARS = 96;

/** Decoded peaks of the file, or null while unknown (too large, not decodable, or still decoding). */
function usePeaks(url: string, size: number): number[] | null {
  const [peaks, setPeaks] = useState<number[] | null>(null);
  useEffect(() => {
    if (size > WAVEFORM_MAX_BYTES || typeof AudioContext === 'undefined') return;
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch(url, { signal: abort.signal });
        const bytes = await response.arrayBuffer();
        const context = new AudioContext();
        try {
          const decoded = await context.decodeAudioData(bytes);
          if (!abort.signal.aborted) setPeaks(computePeaks(decoded.getChannelData(0), BARS));
        } finally {
          void context.close();
        }
      } catch {
        // Not decodable here: the plain bar stays.
      }
    })();
    return () => abort.abort();
  }, [url, size]);
  return peaks;
}

function useAudioInfo(itemId: string, sha: string): AudioInfo | null {
  const [state, setState] = useState<{ key: string; info: AudioInfo } | null>(null);
  const key = `${itemId}:${sha}`;
  useEffect(() => {
    let live = true;
    // The public share page cannot ask: no tags there.
    fetchAudioInfo(itemId).then(
      (info) => live && setState({ key, info }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [itemId, key]);
  return state?.key === key ? state.info : null;
}

export function AudioViewer({ item, source, mode }: ViewerProps) {
  const audio = useRef<HTMLAudioElement>(null);
  // Tied to the URL that failed: a new one (a renewed token) gets a fresh try instead of keeping the error.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = failedUrl === source.url;
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const info = useAudioInfo(item.id, source.sha);
  const peaks = usePeaks(source.url, source.size);
  const cover = source.variantUrl('m');
  const compact = mode === 'compact';

  const seekTo = (seconds: number) => {
    const el = audio.current;
    if (el && Number.isFinite(el.duration)) el.currentTime = Math.min(Math.max(0, seconds), el.duration);
  };
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    // play() also rejects when a pause interrupts it or autoplay is refused; only an unplayable source is a failure.
    if (el.paused) void el.play().catch((error: unknown) => error instanceof DOMException && error.name === 'NotSupportedError' && setFailedUrl(source.url));
    else el.pause();
  };
  const onKey = (event: KeyboardEvent) => {
    const el = audio.current;
    if (!el || (event.target as HTMLElement).tagName === 'INPUT') return;
    const handled = { ' ': () => toggle(), ArrowLeft: () => seekTo(el.currentTime - 5), ArrowRight: () => seekTo(el.currentTime + 5), m: () => (el.muted = !el.muted) }[event.key];
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
      handled();
    }
  };
  const nextSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1;
    setSpeed(next);
    if (audio.current) audio.current.playbackRate = next;
  };

  if (failed) return <ViewerMessage source={source}>Can’t play this format in the browser.</ViewerMessage>;
  const title = info?.title ?? item.name;
  const subtitle = [info?.artist, info?.album, info?.year ? String(info.year) : ''].filter(Boolean).join(' · ');
  const fraction = duration > 0 ? time / duration : 0;

  return (
    <div
      onKeyDown={onKey}
      className={`flex flex-col items-center gap-4 rounded-[18px] border border-[var(--line)] bg-[var(--paper)] ${compact ? 'w-full p-4' : 'w-[460px] max-w-full p-8'}`}
      data-testid="viewer-audio"
    >
      <span aria-hidden="true" className={`flex flex-none items-center justify-center overflow-hidden rounded-[22px] bg-[var(--paper-2)] text-[var(--ink-3)] ${compact ? 'h-24 w-24' : 'h-52 w-52'}`}>
        {cover ? <img src={cover} alt="" data-testid="audio-cover" className="h-full w-full object-cover" /> : <Music className="h-12 w-12" strokeWidth={1.4} />}
      </span>
      <div className="w-full text-center">
        <p className="truncate text-[17px] font-semibold text-[var(--ink)]" data-testid="audio-title">{title}</p>
        {subtitle ? <p className="truncate text-[13.5px] text-[var(--ink-2)]" data-testid="audio-subtitle">{subtitle}</p> : null}
      </div>

      {/* The native element does the playing. It is visually hidden but kept rendered (browsers do not render an audio element without controls), and out of the tab order: the controls below are the player. */}
      <audio
        ref={audio}
        src={source.url}
        preload="metadata"
        aria-label={item.name}
        data-testid="viewer-media"
        className="sr-only"
        controls
        tabIndex={-1}
        onError={() => setFailedUrl(source.url)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
      />
      <div className="flex w-full items-center gap-3">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? 'Pause' : 'Play'}
          className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-[var(--coral-strong)] text-[var(--color-button-primary-text)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          {playing ? <Pause className="h-5 w-5" aria-hidden="true" /> : <Play className="h-5 w-5" aria-hidden="true" />}
        </button>
        <div className="relative h-10 min-w-0 flex-1">
          {peaks ? (
            <div aria-hidden="true" className="absolute inset-0 flex items-center gap-[2px]" data-testid="audio-waveform">
              {peaks.map((p, i) => (
                <span key={i} className={`flex-1 rounded-full ${(i + 0.5) / peaks.length <= fraction ? 'bg-[var(--ink)]' : 'bg-[var(--line-2)]'}`} style={{ height: `${Math.max(8, p * 100)}%` }} />
              ))}
            </div>
          ) : (
            <div aria-hidden="true" className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[var(--line-2)]">
              <div className="h-full rounded-full bg-[var(--ink)]" style={{ width: `${fraction * 100}%` }} />
            </div>
          )}
          <input
            type="range"
            aria-label="Seek"
            min={0}
            max={duration > 0 ? duration : 0}
            step={0.1}
            value={Math.min(time, duration || 0)}
            onChange={(e) => seekTo(Number(e.target.value))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>
        <span className="w-[84px] flex-none text-right text-[12.5px] tabular-nums text-[var(--ink-2)]" data-testid="audio-time">
          {formatClock(time)} / {formatClock(duration)}
        </span>
        <button
          type="button"
          onClick={nextSpeed}
          aria-label={`Playback speed ${speed}×, change`}
          className="h-8 flex-none rounded-full border border-[var(--line-2)] px-2.5 text-[12.5px] font-medium tabular-nums text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        >
          {speed}×
        </button>
      </div>
    </div>
  );
}
