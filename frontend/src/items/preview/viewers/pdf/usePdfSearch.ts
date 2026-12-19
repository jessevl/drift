/**
 * @file usePdfSearch.ts
 * @description Text search across a PDF's pages with pdf.js: pages are read one after another in the background (hits appear as they are found), and a new query cancels the old run.
 * Used by: PdfPagesViewer.
 */
import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

export interface PdfSearch {
  /** Pages with at least one hit, in order, and how many hits each has. */
  hits: { page: number; count: number }[];
  /** Pages read so far. */
  scanned: number;
  done: boolean;
}

const EMPTY: PdfSearch = { hits: [], scanned: 0, done: true };

function countOf(haystack: string, needle: string): number {
  let count = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) count++;
  return count;
}

export function usePdfSearch(pdf: PDFDocumentProxy, query: string): PdfSearch {
  const needle = query.trim().toLowerCase();
  const [state, setState] = useState<{ needle: string; result: PdfSearch }>({ needle: '', result: EMPTY });

  useEffect(() => {
    if (needle === '') return;
    let live = true;
    void (async () => {
      const hits: PdfSearch['hits'] = [];
      for (let page = 1; page <= pdf.numPages && live; page++) {
        const proxy = await pdf.getPage(page);
        const content = await proxy.getTextContent();
        if (!live) return;
        const text = content.items.map((item) => ('str' in item ? item.str : '')).join(' ').toLowerCase();
        const count = countOf(text, needle);
        if (count > 0) hits.push({ page, count });
        // Report every few pages: one render per page would make a long document stutter.
        if (page % 10 === 0 || page === pdf.numPages || count > 0) setState({ needle, result: { hits: [...hits], scanned: page, done: page === pdf.numPages } });
      }
    })().catch(() => live && setState({ needle, result: { hits: [], scanned: 0, done: true } }));
    return () => {
      live = false;
    };
  }, [pdf, needle]);

  if (needle === '') return EMPTY;
  return state.needle === needle ? state.result : { hits: [], scanned: 0, done: false };
}
