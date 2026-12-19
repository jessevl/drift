/**
 * @file PdfPagesViewer.tsx
 * @description The PDF viewer: virtualized pages drawn by pdf.js and Quick Look's control pill under them (page, zoom, rotate, page thumbnails and text search with next/previous hit). The compact mode (side panel) shows the server's first-page thumbnail, and draws page 1 itself only when there is none yet.
 * Based on planneer@a73f6b2:frontend/src/components/common/PdfFirstPagePreview.tsx
 *
 * Used by: the preview registry.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronUp, PanelLeft, Search } from '@/items/icons/lucide';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ViewerProps } from '../registry';
import { PdfCanvas } from './pdf/PdfCanvas';
import { PdfThumbs } from './pdf/PdfThumbs';
import { usePdfDocument } from './pdf/usePdfDocument';
import { usePdfSearch } from './pdf/usePdfSearch';
import { useFilmstripDetail } from '../useFilmstripDetail';
import { ViewerLoading, ViewerMessage } from './shared';
import { PillButton, ViewerPill } from './ViewerPill';

const GAP = 16;
const MAX_FIT_WIDTH = 860;

export function PdfPagesViewer(props: ViewerProps) {
  const thumb = props.source.variantUrl('m');
  if (props.mode === 'compact' && thumb) {
    return (
      <div className="flex max-h-[300px] items-center justify-center overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)]">
        <img src={thumb} alt={`First page of ${props.item.name}`} data-testid="viewer-pdf-thumb" className="max-h-[300px] max-w-full object-contain" />
      </div>
    );
  }
  return <PdfDocument {...props} />;
}

function PdfDocument(props: ViewerProps) {
  const state = usePdfDocument(props.source.url);
  if (state.status === 'loading') {
    // The server's first-page picture stands in for page 1 at once (it is cached on the device or a few KB away), so Quick Look answers before pdf.js has loaded; the real page replaces it in the same spot.
    const first = props.source.variantUrl('l') ?? props.source.variantUrl('m');
    return first ? (
      <div className="flex h-full w-full items-center justify-center p-5" aria-busy="true">
        <img src={first} alt={`First page of ${props.item.name}`} data-testid="viewer-pdf-placeholder" className="max-h-full max-w-[860px] rounded-[4px] bg-white object-contain shadow-[0_2px_6px_rgba(0,0,0,.12)]" />
      </div>
    ) : (
      <ViewerLoading label="Opening the PDF…" />
    );
  }
  if (state.status === 'error') return <ViewerMessage source={props.source}>This PDF can’t be opened here.</ViewerMessage>;
  return props.mode === 'compact' ? <PdfFirstPage pdf={state.pdf} name={props.item.name} /> : <PdfFull pdf={state.pdf} {...props} />;
}

function PdfFirstPage({ pdf, name }: { pdf: PDFDocumentProxy; name: string }) {
  return (
    <div className="flex justify-center overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] p-2">
      <PdfCanvas pdf={pdf} page={1} width={260} label={`First page of ${name}`} />
    </div>
  );
}

/** The size of an element, kept current. */
function useSize(ref: React.RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

function PdfFull({ pdf, item, zoom, onZoomChange }: ViewerProps & { pdf: PDFDocumentProxy }) {
  const scroller = useRef<HTMLDivElement>(null);
  const box = useSize(scroller);
  const [aspect, setAspect] = useState(1.41);
  const [thumbs, setThumbs] = useState(false);
  const [searching, setSearching] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [query, setQuery] = useState('');
  const [hit, setHit] = useState(0);
  const search = usePdfSearch(pdf, query);

  useEffect(() => {
    let live = true;
    void pdf.getPage(1).then((page) => {
      const view = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
      if (live) setAspect(view.height / view.width);
    });
    return () => {
      live = false;
    };
  }, [pdf, rotation]);

  // "Fit" is a whole page in view: limited by the height, and by the width on a narrow window.
  const fit = Math.max(160, Math.min(box.width - 40, MAX_FIT_WIDTH, (box.height - GAP * 2) / aspect));
  const width = Math.round(fit * zoom);
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtual = useVirtualizer({
    count: pdf.numPages,
    getScrollElement: () => scroller.current,
    estimateSize: () => Math.round(width * aspect) + GAP,
    overscan: 2,
  });
  // The estimate changes with the width; measured rows keep their real height.
  useEffect(() => virtual.measure(), [virtual, width, aspect]);

  const offset = virtual.scrollOffset ?? 0;
  const current = (virtual.getVirtualItems().find((row) => row.end > offset + 60)?.index ?? 0) + 1;
  const jump = (page: number) => virtual.scrollToIndex(page - 1, { align: 'start' });
  const step = (direction: 1 | -1) => {
    if (search.hits.length === 0) return;
    const next = (hit + direction + search.hits.length) % search.hits.length;
    setHit(next);
    const target = search.hits[next];
    if (target) jump(target.page);
  };
  // A new search shows its first hit as soon as it is found.
  const firstHit = search.hits[0]?.page;
  useEffect(() => {
    if (firstHit !== undefined) virtual.scrollToIndex(firstHit - 1, { align: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the virtualizer instance changes every render; only a new first hit should scroll
  }, [firstHit, query]);
  useFilmstripDetail(`Page ${current} of ${pdf.numPages}`);
  const total = search.hits.reduce((sum, h) => sum + h.count, 0);
  const found = search.hits[Math.min(hit, search.hits.length - 1)];

  return (
    <div className="flex h-full w-full flex-col items-center gap-3" data-testid="viewer-pdf">
      <div className="flex min-h-0 w-full flex-1 gap-3">
        {thumbs ? <PdfThumbs pdf={pdf} current={current} aspect={aspect} onJump={jump} /> : null}
        <div ref={scroller} className="min-w-0 flex-1 overflow-auto rounded-[6px]" tabIndex={0} aria-label={`Pages of ${item.name}`}>
          <div className="relative mx-auto" style={{ height: virtual.getTotalSize(), width: width + 40 }}>
            {virtual.getVirtualItems().map((row) => (
              <div key={row.key} data-index={row.index} ref={virtual.measureElement} className="absolute left-0 flex w-full justify-center" style={{ top: row.start, paddingBottom: GAP, paddingTop: row.index === 0 ? GAP : 0 }}>
                <div className="overflow-hidden rounded-[4px] shadow-[0_2px_6px_rgba(0,0,0,.12)]">
                  <PdfCanvas pdf={pdf} page={row.index + 1} width={width} rotation={rotation} label={`Page ${row.index + 1}`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {searching ? (
        <form
          role="search"
          className="flex max-w-full flex-none items-center gap-1 rounded-full bg-black/80 px-2 py-1 text-white shadow-[0_0_0_1px_rgb(255_255_255/0.12)] backdrop-blur-xl"
          onSubmit={(event) => {
            event.preventDefault();
            step(1);
          }}
        >
          <Search className="h-4 w-4 text-white/60" aria-hidden="true" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setHit(0);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') {
                setSearching(false);
                setQuery('');
              }
            }}
            aria-label={`Search in ${item.name}`}
            placeholder="Search"
            className="h-8 w-40 rounded-full border-0 bg-transparent px-2 text-[13px] text-white outline-none placeholder:text-white/50"
          />
          {query.trim() !== '' ? (
            <>
              <span data-testid="pdf-search-status" className="min-w-[96px] text-[12.5px] tabular-nums text-white/70">
                {total === 0 ? (search.done ? 'No matches' : `Searching… ${search.scanned}/${pdf.numPages}`) : `${total} match${total === 1 ? '' : 'es'}${found ? ` · page ${found.page}` : ''}`}
              </span>
              <PillButton label="Previous match" onClick={() => step(-1)}>
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              </PillButton>
              <PillButton label="Next match" onClick={() => step(1)}>
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </PillButton>
            </>
          ) : null}
        </form>
      ) : null}
      <ViewerPill
        page={{ current, total: pdf.numPages, onPage: jump, testId: 'pdf-page-indicator' }}
        zoom={{ value: zoom, onChange: onZoomChange }}
        rotate={{ onRotate: () => setRotation((turn) => (turn + 90) % 360) }}
        leading={
          <PillButton label="Page thumbnails" pressed={thumbs} onClick={() => setThumbs((on) => !on)}>
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </PillButton>
        }
        trailing={
          <PillButton
            label="Search in document"
            pressed={searching}
            onClick={() => {
              if (searching) setQuery('');
              setSearching((on) => !on);
            }}
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </PillButton>
        }
      />
    </div>
  );
}
