/**
 * @file audioPeaks.ts
 * @description Pure helpers of the audio player: the loudness peaks drawn as the waveform bar (the largest sample of each slice of the first channel, scaled to 0..1) and the clock text of a position.
 * Used by: AudioViewer.
 */

/** The audio length above which the file is not decoded for a waveform (it would hold the whole file in memory). */
export const WAVEFORM_MAX_BYTES = 30 << 20;

/** `bars` peaks of a channel: the largest absolute sample in each slice, scaled so the loudest bar is 1. Silence gives zeros. */
export function computePeaks(samples: Float32Array, bars: number): number[] {
  if (bars <= 0 || samples.length === 0) return [];
  const peaks = new Array<number>(bars).fill(0);
  const slice = samples.length / bars;
  let loudest = 0;
  for (let b = 0; b < bars; b++) {
    const from = Math.floor(b * slice);
    const to = Math.max(from + 1, Math.floor((b + 1) * slice));
    // A long slice is sampled at most 2,000 times: the shape matters, not every sample.
    const step = Math.max(1, Math.floor((to - from) / 2000));
    let max = 0;
    for (let i = from; i < to && i < samples.length; i += step) max = Math.max(max, Math.abs(samples[i] ?? 0));
    peaks[b] = max;
    loudest = Math.max(loudest, max);
  }
  return loudest > 0 ? peaks.map((p) => p / loudest) : peaks;
}

/** `0:05`, `3:27`, `1:02:03`; anything that is not a finite position reads `0:00`. */
export function formatClock(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
