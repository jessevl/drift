/**
 * @file useClientPoster.ts
 * @description Gives a video a poster after it is first opened: the server has no video decoder, so the browser seeks a hidden copy of the video to 10%, draws that frame on a canvas and sends the PNG to `PUT /api/items/{id}/thumbnail`. Only for signed-in people, only when the server knows no thumbnail for the file, and once per file and session. A failed capture is forgotten silently: the glyph stays.
 * Used by: MediaViewer.
 */
import { useEffect } from 'react';
import { putThumbnail } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import type { FileSource } from '../useFileSource';

const MAX_WIDTH = 512;
const attempted = new Set<string>();

/** Draws one frame of the video at `fraction` of its length as a PNG; null when the browser cannot decode it. */
export function captureFrame(url: string, fraction: number, signal: AbortSignal): Promise<Blob | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;
    const done = (blob: Blob | null) => {
      video.removeAttribute('src');
      video.load();
      resolve(blob);
    };
    const timeout = setTimeout(() => done(null), 20_000);
    signal.addEventListener('abort', () => done(null), { once: true });
    video.onerror = () => done(null);
    // Only the seek to the wanted frame counts; the first seek, below, only teaches the browser the length.
    let aimed = false;
    const aim = () => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) return done(null);
      aimed = true;
      video.currentTime = video.duration * fraction;
    };
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) return aim();
      // A recording (MediaRecorder) has no length in its header: seeking far past the end makes the browser find it.
      const learned = () => {
        if (aimed || !Number.isFinite(video.duration)) return;
        video.ondurationchange = null;
        video.ontimeupdate = null;
        aim();
      };
      video.ondurationchange = learned;
      video.ontimeupdate = learned;
      video.currentTime = 1e101;
    };
    video.onseeked = () => {
      if (!aimed) return;
      clearTimeout(timeout);
      const scale = Math.min(1, MAX_WIDTH / (video.videoWidth || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext('2d');
      if (!context || video.videoWidth === 0) return done(null);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => done(blob), 'image/png');
    };
    video.src = url;
  });
}

export function useClientPoster(item: Pick<Item, 'id' | 'mime'>, source: FileSource, kind: 'video'): void {
  const wanted = kind === 'video' && source.mime.startsWith('video/') && source.token !== '' && Object.keys(source.thumbs).length === 0;
  useEffect(() => {
    if (!wanted || attempted.has(source.sha)) return;
    const abort = new AbortController();
    void captureFrame(source.url, 0.1, abort.signal)
      .then((blob) => {
        if (abort.signal.aborted) return undefined;
        // Only a finished attempt counts (a re-run of this effect must be able to try again): a frame that could not be drawn is not retried.
        attempted.add(source.sha);
        return blob ? putThumbnail(item.id, blob) : undefined;
      })
      .catch(() => attempted.delete(source.sha));
    return () => abort.abort();
  }, [wanted, item.id, source.sha, source.url]);
}
