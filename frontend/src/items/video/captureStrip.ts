/**
 * @file captureStrip.ts
 * @description Renders a video's scrub strip in the browser: one offscreen video, seeked sequentially to evenly spaced times, each frame drawn at about 160 px beside the last on one canvas and encoded as a single WebP (about 50 KB), or as a JPEG where the browser cannot encode WebP (Safari). Resolves null when the browser cannot decode the video, so nothing is stored then and the tile falls back to seeking on hover.
 * Used by: stripBackfill.
 */
import { frameSize, STRIP_FRAMES } from './stripModel';

export interface CapturedStrip {
  blob: Blob;
  frames: number;
  duration: number;
}

const SEEK_TIMEOUT_MS = 8000;
const TARGET_BYTES = 120 * 1024;

function seek(video: HTMLVideoElement, time: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), SEEK_TIMEOUT_MS);
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      video.onseeked = null;
      video.onerror = null;
      resolve(ok && !signal.aborted);
    };
    video.onseeked = () => finish(true);
    video.onerror = () => finish(false);
    video.currentTime = time;
  });
}

/** Encodes as the type, or null when the browser quietly gave another one (Safari answers a WebP request with a PNG). */
function encodeAs(canvas: HTMLCanvasElement, type: 'image/webp' | 'image/jpeg', quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob && blob.type === type ? blob : null), type, quality));
}

/** The strip as WebP; JPEG (larger for the same look, so a lower quality) where WebP cannot be encoded. */
async function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  const webp = await encodeAs(canvas, 'image/webp', quality);
  return webp ?? (await encodeAs(canvas, 'image/jpeg', quality * 0.9));
}

/** One decode pass over the video; the video element is released before this resolves. */
export async function captureStrip(url: string, signal: AbortSignal, frames = STRIP_FRAMES): Promise<CapturedStrip | null> {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  const release = () => {
    video.onloadedmetadata = null;
    video.removeAttribute('src');
    video.load();
  };
  try {
    const ready = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), SEEK_TIMEOUT_MS);
      video.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve(true);
      };
      video.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      signal.addEventListener('abort', () => resolve(false), { once: true });
      video.src = url;
    });
    const duration = video.duration;
    if (!ready || !Number.isFinite(duration) || duration <= 0 || video.videoWidth === 0) return null;
    const size = frameSize(video.videoWidth, video.videoHeight);
    const canvas = document.createElement('canvas');
    canvas.width = size.width * frames;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    for (let i = 0; i < frames; i++) {
      if (!(await seek(video, ((i + 0.5) / frames) * duration, signal))) return null;
      context.drawImage(video, i * size.width, 0, size.width, size.height);
    }
    let blob = await encode(canvas, 0.6);
    if (blob && blob.size > TARGET_BYTES) blob = await encode(canvas, 0.35);
    canvas.width = canvas.height = 0; // release the sprite's pixels now
    return blob ? { blob, frames, duration } : null;
  } finally {
    release();
  }
}
