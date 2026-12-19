/**
 * @file pdfPreload.test.ts
 * @description Tests that pdf.js is fetched only when a PDF is approached: a hovered row that names a PDF starts it once, another file does not.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loadPdfjs = vi.fn(() => Promise.resolve({}));
vi.mock('@/items/preview/viewers/pdf/usePdfDocument', () => ({ loadPdfjs: () => loadPdfjs() }));
vi.mock('@/items/preview/registry', () => ({ viewerFor: () => ({ Viewer: { preload: () => Promise.resolve() } }) }));

describe('watchForPdf', () => {
  let stop = () => {};
  beforeEach(() => {
    vi.resetModules();
    loadPdfjs.mockClear();
    document.body.innerHTML = '<div role="row" id="pdf"><span id="pdf-name">Car insurance.pdf</span></div><div role="row" id="jpg"><span id="jpg-name">Holiday.jpg</span></div>';
  });
  afterEach(() => stop());

  it('fetches pdf.js once when a PDF row is hovered, and not for another file', async () => {
    const { watchForPdf } = await import('./pdfPreload');
    stop = watchForPdf();
    document.getElementById('jpg-name')?.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(loadPdfjs).not.toHaveBeenCalled();
    document.getElementById('pdf-name')?.dispatchEvent(new Event('pointerover', { bubbles: true }));
    document.getElementById('pdf-name')?.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(loadPdfjs).toHaveBeenCalledTimes(1);
  });
});
