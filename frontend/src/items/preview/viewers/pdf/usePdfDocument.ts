/**
 * @file usePdfDocument.ts
 * @description Opens a PDF with pdf.js (loaded on demand, with its worker as a separate asset) and streams it with Range requests, so the first page can draw before the file has arrived.
 * Used by: PdfPagesViewer.
 */
import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

export type PdfState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; pdf: PDFDocumentProxy };

export async function loadPdfjs() {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

export function usePdfDocument(url: string): PdfState {
  const [state, setState] = useState<{ url: string; value: PdfState }>({ url, value: { status: 'loading' } });

  useEffect(() => {
    let live = true;
    let destroy: (() => void) | null = null;
    loadPdfjs()
      .then((pdfjs) => {
        if (!live) return;
        const task = pdfjs.getDocument({ url, rangeChunkSize: 1 << 17, disableAutoFetch: true });
        destroy = () => void task.destroy();
        return task.promise;
      })
      .then((pdf) => {
        if (live && pdf) setState({ url, value: { status: 'ready', pdf } });
      })
      .catch(() => live && setState({ url, value: { status: 'error' } }));
    return () => {
      live = false;
      destroy?.();
    };
  }, [url]);

  return state.url === url ? state.value : { status: 'loading' };
}
