/**
 * @file OdtViewer.tsx
 * @description OpenDocument text (odt) as a page of headings, paragraphs, lists, tables, links and pictures. The server turns the document into a small HTML subset (links other than http, https and mailto are dropped there); here it is sanitized once more with DOMPurify, links open in a new tab, and pictures are loaded from the file by entry path with the blob token. The compact mode shows the file's own embedded thumbnail when it has one, else the text excerpt.
 * Used by: the preview registry.
 */
import { useMemo } from 'react';
import { entryUrl } from '@/api/previewApi';
import type { ViewerProps } from '../registry';
import { ViewerLoading, ViewerMessage } from './shared';
import { useOutline } from './useOutline';
import { useSanitizedHtml } from './useSanitizedHtml';

const PAGE =
  'mx-auto max-w-[780px] bg-[var(--paper)] px-10 py-8 text-[15px] leading-[1.7] text-[var(--ink)] [&_a]:text-[var(--coral-ink)] [&_a]:underline [&_h1]:mb-3 [&_h1]:mt-6 [&_h1]:text-[26px] [&_h1]:font-bold ' +
  '[&_h2]:mb-2 [&_h2]:mt-5 [&_h2]:text-[21px] [&_h2]:font-semibold [&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:text-[17px] [&_h3]:font-semibold [&_img]:my-2 [&_img]:max-w-full [&_li]:my-0.5 [&_p]:my-2 ' +
  '[&_table]:my-3 [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--line)] [&_td]:px-2 [&_td]:py-1 [&_ul]:list-disc [&_ul]:pl-6';

export function OdtViewer({ item, source, mode }: ViewerProps) {
  const compact = mode === 'compact';
  const thumb = compact ? source.variantUrl('m') : null;
  const state = useOutline(item.id, source.sha, !compact);
  const html = state.status === 'ready' ? (state.outline.html ?? '') : '';
  const safe = useSanitizedHtml(html);
  const body = useMemo(() => ({ __html: pointPicturesAtTheFile(safe, item.id, source.token) }), [safe, item.id, source.token]);

  if (thumb) {
    return (
      <div className="flex max-h-[240px] items-center justify-center overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)]" data-testid="viewer-odt">
        <img src={thumb} alt={`First page of ${item.name}`} className="max-h-[240px] max-w-full object-contain" />
      </div>
    );
  }
  if (compact) {
    return (
      <div className="max-h-[220px] overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] p-3 text-[13px] leading-[1.6] text-[var(--ink-2)]" data-testid="viewer-odt">
        {item.excerpt || 'No text to show.'}
      </div>
    );
  }
  if (state.status === 'loading') return <ViewerLoading />;
  if (state.status === 'error') return <ViewerMessage source={source}>This document can’t be shown here.</ViewerMessage>;
  return (
    <div className="h-full w-full overflow-auto rounded-[6px] bg-[var(--paper-2)] py-4" data-testid="viewer-odt" tabIndex={0} aria-label={item.name}>
      {/* Built from escaped text and a fixed tag list on the server, then sanitized by DOMPurify. */}
      <div className={PAGE} dangerouslySetInnerHTML={body} />
      {state.outline.truncated ? <p className="pb-4 pt-2 text-center text-[13px] text-[var(--ink-2)]">The document is long: only the start is shown.</p> : null}
    </div>
  );
}

/** Gives every picture the URL of its entry inside the file. */
function pointPicturesAtTheFile(html: string, itemId: string, token: string): string {
  if (!html.includes('data-entry')) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const img of doc.querySelectorAll('img[data-entry]')) {
    img.setAttribute('src', entryUrl(itemId, img.getAttribute('data-entry') ?? '', token));
    img.setAttribute('loading', 'lazy');
    img.removeAttribute('data-entry');
  }
  return doc.body.innerHTML;
}
