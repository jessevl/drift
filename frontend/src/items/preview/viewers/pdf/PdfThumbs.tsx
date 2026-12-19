/**
 * @file PdfThumbs.tsx
 * @description The page thumbnails beside a PDF: a virtualized column of small pages, the current one marked in coral; a click jumps to the page.
 * Used by: PdfPagesViewer (full mode).
 */
import { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PdfCanvas } from './PdfCanvas';

const WIDTH = 84;

export function PdfThumbs({ pdf, current, aspect, onJump }: { pdf: PDFDocumentProxy; current: number; aspect: number; onJump: (page: number) => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const height = Math.round(WIDTH * aspect) + 26;
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtual = useVirtualizer({ count: pdf.numPages, getScrollElement: () => scroller.current, estimateSize: () => height, overscan: 4 });

  return (
    <div ref={scroller} data-testid="pdf-thumbs" aria-label="Page thumbnails" className="h-full w-[116px] flex-none overflow-y-auto rounded-[13px] border border-[var(--line-2)] bg-[var(--paper)]">
      <div className="relative w-full" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((row) => {
          const page = row.index + 1;
          const active = page === current;
          return (
            <button
              key={row.key}
              type="button"
              aria-label={`Go to page ${page}`}
              aria-current={active ? 'true' : undefined}
              onClick={() => onJump(page)}
              className="absolute left-0 flex w-full flex-col items-center gap-1 pt-2 focus-visible:outline-none"
              style={{ top: row.start, height: row.size }}
            >
              <span className={`overflow-hidden rounded-[4px] ${active ? 'ring-2 ring-[var(--coral)]' : 'ring-1 ring-[var(--line-2)]'}`}>
                <PdfCanvas pdf={pdf} page={page} width={WIDTH} label={`Thumbnail of page ${page}`} />
              </span>
              <span className={`text-[11px] tabular-nums ${active ? 'font-semibold text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'}`}>{page}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
