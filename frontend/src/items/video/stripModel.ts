/**
 * @file stripModel.ts
 * @description The pure parts of video scrubbing: what `meta.strip` says about a video's sprite of frames, which frame and which time lie under a pointer position, and where to put one image so only that frame shows.
 * Used by: VideoScrub, stripBackfill, the tiles.
 */

/** Frames the browser draws into one strip and the longest side of each, in pixels. */
export const STRIP_FRAMES = 16;
export const STRIP_FRAME_SIDE = 160;

export interface StripInfo {
  frames: number;
  duration: number;
}

/** The strip a video's `meta.strip` describes, or null when it has none (or a malformed one). */
export function stripOf(meta: unknown): StripInfo | null {
  if (typeof meta !== 'object' || meta === null) return null;
  const strip = (meta as { strip?: unknown }).strip;
  if (typeof strip !== 'object' || strip === null) return null;
  const { frames, duration } = strip as { frames?: unknown; duration?: unknown };
  if (typeof frames !== 'number' || typeof duration !== 'number' || !Number.isInteger(frames) || frames < 2 || duration <= 0) return null;
  return { frames, duration };
}

/** The pointer's position across the tile as 0..1 (clamped). */
export function fractionAt(clientX: number, left: number, width: number): number {
  if (width <= 0) return 0;
  return Math.min(1, Math.max(0, (clientX - left) / width));
}

/** The frame under a position of 0..1: the strip is cut into equal slices. */
export function frameIndex(fraction: number, frames: number): number {
  return Math.min(frames - 1, Math.max(0, Math.floor(fraction * frames)));
}

export interface Size {
  width: number;
  height: number;
}

/**
 * CSS for one frame of a strip drawn like the poster (`object-fit: cover`): the frame keeps its shape, fills the tile
 * and is cropped evenly on the long side. Stretching the sprite to the tile instead would squash a portrait video in a
 * landscape tile. `image` is the whole sprite's size in pixels.
 */
export function framePosition(index: number, frames: number, image: Size, tile: Size): { backgroundSize: string; backgroundPosition: string } {
  const frameWidth = image.width / frames;
  const scale = Math.max(tile.width / frameWidth, tile.height / image.height);
  const width = frameWidth * scale;
  const height = image.height * scale;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    backgroundSize: `${round(image.width * scale)}px ${round(height)}px`,
    backgroundPosition: `${round((tile.width - width) / 2 - index * width)}px ${round((tile.height - height) / 2)}px`,
  };
}

/** The time a position stands for, in seconds (the middle of its frame's slice when frames are known). */
export function timeAt(fraction: number, duration: number, frames?: number): number {
  if (!frames) return fraction * duration;
  return ((frameIndex(fraction, frames) + 0.5) / frames) * duration;
}

/** `0:07`, `1:02`, `1:02:03`: the time under the pointer. */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** The frame size of a strip for a video of this shape: the long side is STRIP_FRAME_SIDE. */
export function frameSize(videoWidth: number, videoHeight: number): { width: number; height: number } {
  if (videoWidth <= 0 || videoHeight <= 0) return { width: STRIP_FRAME_SIDE, height: Math.round((STRIP_FRAME_SIDE * 9) / 16) };
  const scale = STRIP_FRAME_SIDE / Math.max(videoWidth, videoHeight);
  return { width: Math.max(1, Math.round(videoWidth * scale)), height: Math.max(1, Math.round(videoHeight * scale)) };
}
