/**
 * @file SlidesViewer.tsx
 * @description Presentations (pptx, odp) as an outline of slide cards: 16:9 paper cards with the slide's title, text and pictures, and the speaker notes under each card. The server reads the file's XML (no renderer); it is a faithful outline, not a faithful render. The compact mode shows the file's own embedded thumbnail (the first slide as PowerPoint drew it) when there is one, else the first card.
 * Used by: the preview registry.
 */
import { useId, useState } from 'react';
import { ChevronRight } from '@/items/icons/lucide';
import { entryUrl, type SlideOutline } from '@/api/previewApi';
import type { ViewerProps } from '../registry';
import { ViewerLoading, ViewerMessage } from './shared';
import { useOutline } from './useOutline';

export function SlidesViewer({ item, source, mode }: ViewerProps) {
  const compact = mode === 'compact';
  const thumb = compact ? source.variantUrl('m') : null;
  const state = useOutline(item.id, source.sha, !thumb);

  if (thumb) {
    return (
      <div className="flex max-h-[240px] items-center justify-center overflow-hidden rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)]" data-testid="viewer-slides">
        <img src={thumb} alt={`First slide of ${item.name}`} className="max-h-[240px] max-w-full object-contain" />
      </div>
    );
  }
  if (state.status === 'loading') return <ViewerLoading />;
  if (state.status === 'error' || !state.outline.slides?.length) return <ViewerMessage source={source}>This presentation can’t be shown here.</ViewerMessage>;
  const { slides, total = slides.length, truncated } = state.outline;

  if (compact) {
    return (
      <div className="rounded-[13px] border border-[var(--line)] bg-[var(--paper-2)] p-3" data-testid="viewer-slides">
        {slides[0] ? <SlideCard slide={slides[0]} index={0} itemId={item.id} token={source.token} small /> : null}
        <p className="pt-2 text-[12px] text-[var(--ink-2)]">{total === 1 ? '1 slide' : `${total} slides`}</p>
      </div>
    );
  }
  return (
    <div className="h-full w-full overflow-auto rounded-[6px] bg-[var(--paper-2)] px-4 py-5" data-testid="viewer-slides" tabIndex={0} aria-label={`Slides of ${item.name}`}>
      <ol className="mx-auto flex max-w-[760px] flex-col gap-6">
        {slides.map((slide, index) => (
          <li key={index} className="flex flex-col gap-2">
            <SlideCard slide={slide} index={index} itemId={item.id} token={source.token} />
            {slide.notes ? <Notes notes={slide.notes} index={index} /> : null}
          </li>
        ))}
      </ol>
      {truncated ? <p className="mx-auto max-w-[760px] pt-6 text-center text-[13px] text-[var(--ink-2)]">Showing the first {slides.length} of {total} slides.</p> : null}
    </div>
  );
}

function SlideCard({ slide, index, itemId, token, small = false }: { slide: SlideOutline; index: number; itemId: string; token: string; small?: boolean }) {
  return (
    <article
      aria-label={`Slide ${index + 1}${slide.title ? `: ${slide.title}` : ''}`}
      data-testid="slide-card"
      className={`relative flex aspect-[16/9] w-full flex-col gap-2 overflow-hidden rounded-[10px] border border-[var(--line)] bg-[var(--paper)] ${small ? 'p-3' : 'p-6'}`}
    >
      <span className="absolute right-3 top-2 text-[12px] tabular-nums text-[var(--ink-2)]">{index + 1}</span>
      <h3 className={`pr-8 font-semibold text-[var(--ink)] ${small ? 'text-[14px]' : 'text-[22px] leading-tight'}`}>{slide.title || (slide.text.length === 0 && slide.images.length === 0 ? `Slide ${index + 1}` : '')}</h3>
      <div className={`min-h-0 flex-1 overflow-hidden ${small ? 'text-[12px]' : 'text-[15px]'} leading-[1.5] text-[var(--ink-2)]`}>
        {slide.text.map((line, i) => (
          <p key={i} className="mb-1">
            {line}
          </p>
        ))}
      </div>
      {slide.images.length > 0 && !small ? (
        <div className="flex flex-none flex-wrap gap-2">
          {slide.images.slice(0, 4).map((entry) => (
            <img key={entry} src={entryUrl(itemId, entry, token)} alt="" loading="lazy" className="max-h-[140px] max-w-[45%] rounded-[6px] border border-[var(--line)] object-contain" />
          ))}
        </div>
      ) : null}
    </article>
  );
}

function Notes({ notes, index }: { notes: string; index: number }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="text-[13px]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((on) => !on)}
        className="inline-flex h-8 items-center gap-1 rounded-full px-2 text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      >
        <ChevronRight className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
        Notes for slide {index + 1}
      </button>
      {open ? (
        <p id={id} className="whitespace-pre-wrap px-2 pb-1 pt-1 text-[var(--ink)]">
          {notes}
        </p>
      ) : null}
    </div>
  );
}
