/**
 * @file useTimeLeft.ts
 * @description How long an upload still takes, from what it moved over the last half minute: long enough that one quick or slow file does not make the number jump.
 * Used by: the upload tray.
 */
import { useEffect, useRef, useState } from 'react';
import { secondsLeft, type UploadSummary } from '@/stores/selectors/uploads';

const WINDOW_MS = 30_000;
const SAMPLE_MS = 1000;
/** The first estimate waits for this much to go by. */
const FROM_MS = 3000;
/** What a file costs besides its bytes. */
const PER_FILE_BYTES = 32 * 1024;

/** Seconds left; null while nothing is sent or it is too early to tell. */
export function useTimeLeft(summary: UploadSummary, sending: boolean): number | null {
  const moved = useRef(0);
  const [speed, setSpeed] = useState(0);
  useEffect(() => {
    moved.current = summary.bytesMoved + summary.filesMoved * PER_FILE_BYTES;
  }, [summary]);

  useEffect(() => {
    if (!sending) return;
    let samples: Array<{ at: number; moved: number }> = [{ at: Date.now(), moved: moved.current }];
    const timer = setInterval(() => {
      const now = Date.now();
      const current = moved.current;
      // A file that starts over takes its bytes back; measuring starts over with it.
      if (current < (samples.at(-1)?.moved ?? 0)) samples = [];
      samples.push({ at: now, moved: current });
      samples = samples.filter((sample) => now - sample.at <= WINDOW_MS);
      const first = samples[0];
      if (first && now - first.at >= FROM_MS) setSpeed((current - first.moved) / ((now - first.at) / 1000));
    }, SAMPLE_MS);
    return () => {
      clearInterval(timer);
      setSpeed(0);
    };
  }, [sending]);

  return sending ? secondsLeft(summary, speed, PER_FILE_BYTES) : null;
}
