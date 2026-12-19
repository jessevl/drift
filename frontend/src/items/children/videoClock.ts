/**
 * @file videoClock.ts
 * @description The length of a video as a clock ("0:38", "1:02:09") from the seconds its `meta.duration` holds.
 * Used by: VisualMode.
 */

/** "0:38" or "1:02:09" from the seconds a video's `meta.duration` holds; null when it is not there. */
export function clockOf(meta: unknown): string | null {
  const seconds = typeof meta === 'object' && meta !== null && 'duration' in meta ? Number((meta as { duration: unknown }).duration) : NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}
