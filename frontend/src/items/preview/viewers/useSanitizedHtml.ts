/**
 * @file useSanitizedHtml.ts
 * @description Sanitizes HTML with DOMPurify, which loads on first use: scripts, handlers, styles, forms and frames are removed, and every link opens in a new tab without a referrer. Returns an empty string until the sanitizer is ready.
 * Used by: OdtViewer.
 */
import { useEffect, useState } from 'react';

export function useSanitizedHtml(html: string): string {
  const [safe, setSafe] = useState<{ source: string; value: string } | null>(null);

  useEffect(() => {
    if (html === '') return;
    let live = true;
    void import('dompurify').then(({ default: DOMPurify }) => {
      if (!live) return;
      const clean = DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed'], FORBID_ATTR: ['style'], ADD_ATTR: ['target'] });
      // Links open elsewhere and carry no opener or referrer.
      const doc = new DOMParser().parseFromString(clean, 'text/html');
      for (const link of doc.querySelectorAll('a[href]')) {
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noopener noreferrer');
      }
      setSafe({ source: html, value: doc.body.innerHTML });
    });
    return () => {
      live = false;
    };
  }, [html]);

  return safe?.source === html ? safe.value : '';
}
