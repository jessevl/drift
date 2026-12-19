/**
 * @file PdfCanvas.tsx
 * @description One PDF page drawn onto a canvas at a CSS width, sharp on high-density screens. Rendering starts when the component mounts (the virtualized lists mount only what is on screen) and is cancelled when it goes away.
 * Used by: PdfPagesViewer (pages), PdfThumbs (page thumbnails), the compact preview.
 */
import { useEffect, useRef } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

interface PdfCanvasProps {
  pdf: PDFDocumentProxy;
  /** 1-based. */
  page: number;
  /** CSS width in pixels. */
  width: number;
  /** A view rotation in degrees (0, 90, 180, 270) on top of the page's own. */
  rotation?: number;
  /** Called with the page's height at that width once its size is known, so a list can fix its row height. */
  onSize?: (page: number, height: number) => void;
  label: string;
}

export function PdfCanvas({ pdf, page, width, rotation = 0, onSize, label }: PdfCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let cancelled = false;
    let cancel: (() => void) | null = null;
    canvas.removeAttribute('data-rendered');
    void pdf.getPage(page).then(async (proxy) => {
      if (cancelled) return;
      const turn = (proxy.rotate + rotation) % 360;
      const base = proxy.getViewport({ scale: 1, rotation: turn });
      const scale = width / base.width;
      onSize?.(page, base.height * scale);
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = proxy.getViewport({ scale: scale * ratio, rotation: turn });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(width)}px`;
      canvas.style.height = `${Math.floor(base.height * scale)}px`;
      const task = proxy.render({ canvas, viewport });
      cancel = () => task.cancel();
      try {
        await task.promise;
        if (!cancelled) canvas.setAttribute('data-rendered', 'true');
      } catch {
        // A cancelled render rejects; the next effect run draws again.
      }
    });
    return () => {
      cancelled = true;
      cancel?.();
    };
  }, [pdf, page, width, rotation, onSize]);

  return <canvas ref={ref} data-page={page} role="img" aria-label={label} className="block bg-white" />;
}
