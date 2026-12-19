/**
 * @file EpubViewer.tsx
 * @description Books (EPUB) read with epub.js, which loads as its own chunk with JSZip. The file is fetched whole (up to 80 MB: epub.js needs the whole archive) and each chapter is rendered in an iframe sandboxed with `allow-same-origin` only, so a script in a chapter never runs; a restrictive Content-Security-Policy is injected into every chapter, and pictures, styles and fonts come out of the archive as blobs. Paginated or scrolled reading (remembered), a table of contents, three font sizes, and the position (a CFI) remembered per file by its hash in this browser's storage. The compact mode shows the cover.
 * Used by: the preview registry; the public share page.
 */
import { useEffect, useRef, useState } from 'react';
import { BookOpen, List } from '@/items/icons/lucide';
import type { NavItem } from 'epubjs';
import type Rendition from 'epubjs/types/rendition';
import { formatBytes } from '@/lib/format';
import type { ViewerProps } from '../registry';
import { epubPositionKey, FONT_SIZES, readEpubPrefs, readPosition, writeEpubPrefs, writePosition, type ReadingMode } from './epubPrefs';
import { fetchBuffer } from './helpers';
import { ViewerLoading, ViewerMessage } from './shared';

const MAX_BYTES = 80 << 20;

/** What a chapter may load: nothing but pictures, styles and fonts out of the archive (as blobs or data). No scripts, frames, forms or network. */
const CHAPTER_CSP = "default-src 'none'; img-src blob: data:; style-src 'unsafe-inline' blob:; font-src blob: data:";

interface Colors {
  ink: string;
  paper: string;
}

export function EpubViewer({ item, source, mode }: ViewerProps) {
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const shownHref = useRef('');
  const rendition = useRef<Rendition | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [toc, setToc] = useState<NavItem[]>([]);
  const [tocOpen, setTocOpen] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);
  const [prefs, setPrefs] = useState(readEpubPrefs);
  const prefsRef = useRef(prefs);
  const cover = source.variantUrl('m');
  const compact = mode === 'compact';
  const tooBig = source.size > MAX_BYTES;

  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  useEffect(() => {
    const target = host.current;
    if (compact || tooBig || !target) return;
    const abort = new AbortController();
    let book: import('epubjs').Book | null = null;
    void (async () => {
      try {
        const [{ default: ePub }, buffer] = await Promise.all([import('epubjs'), fetchBuffer(source.url, abort.signal)]);
        if (abort.signal.aborted) return;
        book = ePub(buffer);
        const styles = getComputedStyle(target);
        const colors: Colors = { ink: styles.getPropertyValue('--ink').trim() || '#1c1a24', paper: styles.getPropertyValue('--paper').trim() || '#ffffff' };
        const view = book.renderTo(target, { width: '100%', height: '100%', flow: prefsRef.current.mode === 'scrolled' ? 'scrolled-doc' : 'paginated', allowScriptedContent: false, spread: 'none' });
        rendition.current = view;
        view.hooks.content.register((contents: { document: Document }) => {
          const meta = contents.document.createElement('meta');
          meta.httpEquiv = 'Content-Security-Policy';
          meta.content = CHAPTER_CSP;
          contents.document.head.prepend(meta);
          // Keys pressed inside a chapter's frame never reach the page: Escape is passed on, so Quick Look still closes.
          contents.document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          });
        });
        view.themes.default({ body: { color: `${colors.ink} !important`, background: `${colors.paper} !important`, 'line-height': '1.6' }, a: { color: 'inherit' } });
        view.themes.fontSize(`${FONT_SIZES[prefsRef.current.fontStep]}%`);
        const key = epubPositionKey(source.sha);
        await view.display(readPosition(key) ?? undefined);
        if (abort.signal.aborted) return;
        setState('ready');
        void book.loaded.navigation.then((nav) => !abort.signal.aborted && setToc(nav.toc));
        // `relocated` events can arrive late and out of order: only the one for the chapter on screen is trusted, and the
        // chapter alone (its href) is the fallback position.
        view.on('rendered', (section: { href: string }) => {
          shownHref.current = section.href;
          writePosition(key, section.href);
        });
        view.on('relocated', (location: { start: { cfi: string; href?: string; percentage?: number } }) => {
          if (!location.start.href || location.start.href === shownHref.current) writePosition(key, location.start.cfi);
          if (book?.locations.length()) setPercent(Math.round((book.locations.percentageFromCfi(location.start.cfi) ?? 0) * 100));
        });
        // The percentage needs the book's locations, which take a moment: they come after the first page is up.
        void book.ready.then(() => book?.locations.generate(1600)).then(() => {
          const cfi = view.currentLocation() as unknown as { start?: { cfi: string } } | undefined;
          if (cfi?.start && book && !abort.signal.aborted) setPercent(Math.round((book.locations.percentageFromCfi(cfi.start.cfi) ?? 0) * 100));
        });
      } catch {
        if (!abort.signal.aborted) setState('error');
      }
    })();
    return () => {
      abort.abort();
      rendition.current = null;
      book?.destroy();
    };
  }, [source.url, source.sha, compact, tooBig]);

  const update = (next: Partial<typeof prefs>) => {
    const merged = { ...prefs, ...next };
    setPrefs(merged);
    writeEpubPrefs(merged);
    if (next.fontStep !== undefined) rendition.current?.themes.fontSize(`${FONT_SIZES[merged.fontStep]}%`);
    if (next.mode !== undefined) rendition.current?.flow(next.mode === 'scrolled' ? 'scrolled-doc' : 'paginated');
  };

  if (compact) {
    return (
      <div className="flex max-h-[240px] items-center justify-center overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] p-3" data-testid="viewer-epub">
        {cover ? <img src={cover} alt={`Cover of ${item.name}`} className="max-h-[216px] max-w-full rounded-[6px] object-contain" /> : <BookOpen className="h-10 w-10 text-[var(--ink-3)]" aria-hidden="true" />}
      </div>
    );
  }
  if (tooBig) return <ViewerMessage source={source}>Too large to preview ({formatBytes(source.size)}). Download it to read it.</ViewerMessage>;
  if (state === 'error') return <ViewerMessage source={source}>This book can’t be opened here.</ViewerMessage>;

  const button = 'inline-flex h-8 items-center gap-1 rounded-full border border-[var(--line-2)] px-3 text-[13px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
  return (
    <div ref={root} tabIndex={-1} className="flex h-full w-full flex-col overflow-hidden rounded-[6px] bg-[var(--paper)] outline-none" data-testid="viewer-epub">
      <div className="flex h-11 flex-none items-center gap-2 border-b border-[var(--line)] px-3">
        <button type="button" aria-expanded={tocOpen} onClick={() => setTocOpen((on) => !on)} className={button}>
          <List className="h-4 w-4" aria-hidden="true" />
          Contents
        </button>
        <div role="group" aria-label="Text size" className="flex gap-1">
          {FONT_SIZES.map((size, step) => (
            <button key={size} type="button" aria-pressed={prefs.fontStep === step} aria-label={`Text size ${step + 1} of ${FONT_SIZES.length}`} onClick={() => update({ fontStep: step })} className={`${button} ${prefs.fontStep === step ? 'bg-[var(--active)]' : ''}`}>
              <span style={{ fontSize: 11 + step * 3 }}>A</span>
            </button>
          ))}
        </div>
        <button type="button" aria-pressed={prefs.mode === 'scrolled'} onClick={() => update({ mode: (prefs.mode === 'scrolled' ? 'paginated' : 'scrolled') satisfies ReadingMode })} className={button}>
          {prefs.mode === 'scrolled' ? 'Scrolled' : 'Pages'}
        </button>
        <span className="ml-auto text-[12.5px] tabular-nums text-[var(--ink-2)]" data-testid="epub-progress">
          {percent === null ? '' : `${percent}%`}
        </span>
      </div>
      <div className="relative flex min-h-0 flex-1">
        {tocOpen ? (
          <nav aria-label="Table of contents" className="w-[240px] flex-none overflow-auto border-r border-[var(--line)] bg-[var(--paper-2)] py-2" data-testid="epub-toc">
            <ul>
              {toc.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    onClick={() => {
                      void rendition.current?.display(entry.href);
                      setTocOpen(false);
                      // The button that was clicked leaves the page: keep the focus inside the viewer, so Escape still reaches Quick Look.
                      root.current?.focus();
                    }}
                    className="block w-full truncate px-4 py-1.5 text-left text-[13.5px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
                  >
                    {entry.label.trim()}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <div className="relative min-w-0 flex-1">
          {state === 'loading' ? <ViewerLoading label="Opening the book…" /> : null}
          <div ref={host} className="h-full w-full" />
        </div>
      </div>
    </div>
  );
}
