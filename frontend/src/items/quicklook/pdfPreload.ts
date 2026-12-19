/**
 * @file pdfPreload.ts
 * @description Fetches the PDF viewer and pdf.js only when a PDF is about to be opened: one is hovered, focused or touched in a listing, or is a neighbour of the file Quick Look shows. A session that never meets a PDF never downloads them.
 * Used by: QuickLookHost, preload.
 */
import { viewerFor } from '@/items/preview/registry';
import { loadPdfjs } from '@/items/preview/viewers/pdf/usePdfDocument';

let started = false;

/** Safe to call often: the fetch happens once. */
export function preloadPdf(): void {
  if (started) return;
  started = true;
  void viewerFor({ name: 'doc.pdf', mime: 'application/pdf' })?.Viewer.preload();
  void loadPdfjs().catch(() => undefined);
}

const PDF_NAME = /\.pdf(?:\s|$)/i;

/** Whether something under the pointer or focus names a PDF (a row, a tile or a link with the file name as its text or label). */
export function looksLikePdf(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const row = target.closest('[data-item-id], [role="row"], a[href^="/i/"], [aria-label]');
  if (!row) return false;
  const label = row.getAttribute('aria-label') ?? row.getAttribute('data-name') ?? row.textContent?.slice(0, 300) ?? '';
  return PDF_NAME.test(label);
}

/** Listens, for the life of the app, for a PDF being approached. Returns the way to stop. */
export function watchForPdf(): () => void {
  const check = (event: Event) => {
    if (!started && looksLikePdf(event.target)) preloadPdf();
  };
  const events = ['pointerover', 'focusin', 'touchstart'] as const;
  for (const name of events) document.addEventListener(name, check, { capture: true, passive: true });
  return () => {
    for (const name of events) document.removeEventListener(name, check, { capture: true });
  };
}
