/**
 * @file DocxViewer.tsx
 * @description Word documents rendered by docx-preview into a scrollable page stack (fetched whole, up to 30 MB). The compact mode shows the excerpt the server extracted instead, because a page does not fit 300 px.
 * Used by: the preview registry.
 */
import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '@/lib/format';
import type { ViewerProps } from '../registry';
import { ViewerLoading, ViewerMessage } from './shared';
import { fetchBuffer } from './helpers';

const MAX_BYTES = 30 << 20;

export function DocxViewer({ item, source, mode }: ViewerProps) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const compact = mode === 'compact';
  const tooBig = source.size > MAX_BYTES;

  useEffect(() => {
    const target = host.current;
    if (compact || tooBig || !target) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const [{ renderAsync }, buffer] = await Promise.all([import('docx-preview'), fetchBuffer(source.url, abort.signal)]);
        if (abort.signal.aborted) return;
        target.replaceChildren();
        await renderAsync(buffer, target, undefined, { inWrapper: true, ignoreLastRenderedPageBreak: true, breakPages: true });
        setState('ready');
      } catch {
        if (!abort.signal.aborted) setState('error');
      }
    })();
    return () => abort.abort();
  }, [source.url, compact, tooBig]);

  if (compact) {
    return (
      <div className="max-h-[220px] overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] p-3 text-[13px] leading-[1.6] text-[var(--ink-2)]" data-testid="viewer-docx">
        {item.excerpt || 'No text to show.'}
      </div>
    );
  }
  if (tooBig) return <ViewerMessage source={source}>This document ({formatBytes(source.size)}) is too large to preview.</ViewerMessage>;
  if (state === 'error') return <ViewerMessage source={source}>This document can’t be shown here.</ViewerMessage>;
  return (
    <div className="relative h-full w-full overflow-auto rounded-[6px] bg-[var(--paper-2)]" data-testid="viewer-docx">
      {state === 'loading' ? (
        // The text the server extracted shows at once; the pages replace it when docx-preview is done.
        item.excerpt ? (
          <div className="mx-auto my-4 max-w-[640px] rounded-[6px] bg-[var(--paper)] p-8 text-[13px] leading-[1.6] text-[var(--ink-2)]" data-testid="docx-first-look">
            {item.excerpt}
          </div>
        ) : (
          <ViewerLoading label="Opening the document…" />
        )
      ) : null}
      <div ref={host} className="docx-host" />
    </div>
  );
}
