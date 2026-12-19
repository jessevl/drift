/**
 * @file useSharperImage.ts
 * @description Loads a sharper picture when the zoom asks for more pixels than the shown one has (a HEIC, TIFF or raw shown through the server's 1600 px variant), and swaps it in only once it is decoded, so the picture never blanks: until then the variant stays. Once asked for, it keeps loading even if the zoom goes back; a failure (offline, a shared link without a session) leaves the variant.
 * Used by: ZoomableImage.
 */
import { useEffect, useState } from 'react';

/** Where the sharper picture comes from; `key` names it, so a new function for the same picture does not load it again. */
export interface SharperSource {
  key: string;
  load: (signal: AbortSignal) => Promise<Blob>;
}

/** Whether a picture `shownWidth` CSS px wide, zoomed, has fewer pixels than the screen shows of it. */
export function needsSharper(shownWidth: number, zoom: number, pixelRatio: number, naturalWidth: number): boolean {
  return naturalWidth > 0 && shownWidth > 0 && shownWidth * zoom * pixelRatio > naturalWidth;
}

/** The URL to show: `src`, or the sharper picture once it has loaded. */
export function useSharperImage(src: string, sharper: SharperSource | null, wanted: boolean): string {
  const [asked, setAsked] = useState<string | null>(null);
  const [sharp, setSharp] = useState<{ src: string; url: string } | null>(null);
  const key = sharper ? `${src}|${sharper.key}` : null;
  if (wanted && key !== null && asked !== key) setAsked(key);
  const load = asked === key ? (sharper?.load ?? null) : null;

  useEffect(() => {
    if (!load) return undefined;
    const abort = new AbortController();
    let url: string | null = null;
    load(abort.signal)
      .then(async (blob) => {
        if (abort.signal.aborted) return;
        url = URL.createObjectURL(blob);
        const image = new Image();
        image.src = url;
        // Decoded before the swap, so the bigger picture appears at once and nothing flashes.
        await image.decode();
        if (!abort.signal.aborted) setSharp({ src, url });
      })
      .catch(() => undefined);
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
    // The load is named by its key: a new function for the same picture must not start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, src]);

  return sharp?.src === src ? sharp.url : src;
}
