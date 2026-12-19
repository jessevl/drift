/**
 * @file ViewerPill.tsx
 * @description Quick Look's control pill, under the document: previous and next page with "3 / 200", zoom out and in with the percentage (relative to fit), and rotate. A viewer shows only the groups it has (a comic has pages, zoom and rotate, a PDF adds extra buttons such as the page thumbnails and search). Light controls on the dark backdrop; the zoom keys (+, -, 0) work too.
 *
 * A photo has ZoomControl instead, in Quick Look's header (or in a pill under the photo where there is no header, on the share page): zoom out and in through the true-scale stops (trueZoom.ts) with the live percentage, Fit and 100 % (from 1024 px), and rotate; on a phone (below 768 px) only the percentage, which switches between fit and 100 %, and rotate.
 * Used by: the PDF, image and comic viewers.
 */
import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCw } from '@/items/icons/lucide';
import { isFit, isOneToOne, oneToOne, percentLabel, stepZoom, toggleZoom, trueLimits } from '../trueZoom';
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from '../zoom';

// On a phone every button is a 44 px target; the capsule grows with it.
const BUTTON = 'flex h-8 w-8 max-sm:h-11 max-sm:w-11 flex-none items-center justify-center rounded-full text-white/85 outline-none hover:bg-white/10 hover:text-white disabled:opacity-35 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-pressed:bg-white/15 aria-pressed:text-white';
const DIVIDER = <span aria-hidden="true" className="mx-1 h-[18px] w-px flex-none bg-white/15" />;
// Pressed is clearly brighter than hover: with the pointer still on Fit after a press of 1, the two must not look alike.
const TEXT_BUTTON = 'flex h-8 max-sm:h-11 flex-none items-center rounded-full px-2.5 text-[13px] font-medium text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] aria-pressed:bg-white/25 aria-pressed:text-white';
/** The pill's capsule: under the document, or around a photo's zoom where there is no header. */
// Dark glass, not a white tint: under a document the pill sits on a light sheet in the light theme, where white controls on a white tint cannot be read.
const CAPSULE = 'flex h-[42px] max-sm:h-12 max-w-full flex-none items-center whitespace-nowrap rounded-full bg-black/80 px-1.5 shadow-[0_0_0_1px_rgb(255_255_255/0.12)] backdrop-blur-xl';


/** A round icon button for the pill, for the extra buttons a viewer adds (`leading`, `trailing`). */
export function PillButton({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} {...(pressed === undefined ? {} : { 'aria-pressed': pressed })} onClick={onClick} className={BUTTON}>
      {children}
    </button>
  );
}

interface ViewerPillProps {
  page?: { current: number; total: number; onPage: (page: number) => void; testId: string };
  zoom?: { value: number; onChange: (zoom: number) => void };
  rotate?: { onRotate: () => void };
  /** Buttons before the page group (the PDF's thumbnails toggle). */
  leading?: ReactNode;
  /** Buttons after the rotate button (the PDF's search). */
  trailing?: ReactNode;
}

export function ViewerPill({ page, zoom, rotate, leading, trailing }: ViewerPillProps) {
  const groups: ReactNode[] = [];
  if (leading) groups.push(<div key="leading" className="flex items-center gap-0.5">{leading}</div>);
  if (page) {
    groups.push(
      <div key="page" role="group" aria-label="Pages" className="flex items-center gap-0.5">
        <button type="button" aria-label="Previous page" disabled={page.current <= 1} onClick={() => page.onPage(page.current - 1)} className={BUTTON}>
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
        </button>
        <span data-testid={page.testId} aria-label={`Page ${page.current} of ${page.total}`} className="flex-none whitespace-nowrap px-1.5 text-[13px] tabular-nums text-white">
          {page.current} / {page.total}
        </span>
        <button type="button" aria-label="Next page" disabled={page.current >= page.total} onClick={() => page.onPage(page.current + 1)} className={BUTTON}>
          <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>,
    );
  }
  if (zoom) {
    groups.push(
      <div key="zoom" role="group" aria-label="Zoom" className="flex items-center gap-0.5">
        <button type="button" aria-label="Zoom out" disabled={zoom.value <= MIN_ZOOM} onClick={() => zoom.onChange(Math.max(MIN_ZOOM, zoom.value - ZOOM_STEP))} className={BUTTON}>
          <Minus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
        </button>
        <span data-testid="quicklook-zoom" className="min-w-[3ch] px-1 text-center text-[13px] tabular-nums text-white">
          {Math.round(zoom.value * 100)}%
        </span>
        <button type="button" aria-label="Zoom in" disabled={zoom.value >= MAX_ZOOM} onClick={() => zoom.onChange(Math.min(MAX_ZOOM, zoom.value + ZOOM_STEP))} className={BUTTON}>
          <Plus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>,
    );
  }
  if (rotate || trailing) {
    groups.push(
      <div key="more" className="flex items-center gap-0.5">
        {rotate ? (
          <button type="button" aria-label="Rotate" title="Rotate" onClick={rotate.onRotate} className={BUTTON}>
            <RotateCw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          </button>
        ) : null}
        {trailing}
      </div>,
    );
  }
  if (groups.length === 0) return null;
  return (
    <div className="flex flex-none justify-center" data-testid="viewer-pill">
      <div role="toolbar" aria-label="Viewer controls" className={CAPSULE}>
        {groups.flatMap((group, index) => (index === 0 ? [group] : [<span key={`d${index}`}>{DIVIDER}</span>, group]))}
      </div>
    </div>
  );
}

interface ZoomControlProps {
  /** The zoom relative to fit (1 is fit), as the gestures keep it. */
  zoom: number;
  /** The photo's true scale at fit: screen pixels per original pixel (trueZoom.ts). */
  fitScale: number;
  onChange: (zoom: number) => void;
  onRotate?: () => void;
  /** Quick Look's header (a 36 px capsule) or a pill under the photo. */
  placement: 'header' | 'pill';
  /** A phone: only the percentage, which switches between fit and 100 %, and rotate. */
  compact?: boolean;
}

/** A photo's zoom in real pixels and its rotate button; the percentage is a live region, so a screen reader hears each change. */
export function ZoomControl({ zoom, fitScale, onChange, onRotate, placement, compact = false }: ZoomControlProps) {
  const label = percentLabel(zoom * fitScale);
  const limits = trueLimits(fitScale);
  // A photo no larger than the window fits at 100 %: Fit and 100 % then name one view, and only the one chosen last reads as pressed.
  const [chosen, setChosen] = useState<'fit' | 'actual'>('fit');
  const atFit = isFit(zoom);
  const atActual = isOneToOne(zoom, fitScale);
  const fit = atFit && !(atActual && chosen === 'actual');
  const actual = atActual && !(atFit && chosen === 'fit');
  const rotate = onRotate ? (
    <button type="button" aria-label="Rotate" title="Rotate" onClick={onRotate} className={BUTTON}>
      <RotateCw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
    </button>
  ) : null;
  const frame = placement === 'header' ? 'flex h-9 max-sm:h-11 flex-none items-center gap-0.5 rounded-full bg-white/10 px-0.5' : CAPSULE;

  if (compact) {
    return (
      <div role="group" aria-label="Zoom" data-testid="zoom-control" className={frame}>
        <button
          type="button"
          aria-label={atFit ? `Zoom ${label}. Show at 100%` : `Zoom ${label}. Fit to screen`}
          title={atFit ? 'Show at 100%' : 'Fit to screen'}
          onClick={() => onChange(toggleZoom(zoom, fitScale))}
          className={`${TEXT_BUTTON} min-w-[52px] justify-center tabular-nums text-white`}
        >
          <span data-testid="quicklook-zoom">{label}</span>
        </button>
        <output className="sr-only">Zoom {label}</output>
        {rotate}
      </div>
    );
  }
  return (
    <div role="group" aria-label="Zoom" data-testid="zoom-control" className={frame}>
      <button type="button" aria-label="Zoom out" aria-keyshortcuts="-" title="Zoom out (−)" disabled={zoom <= limits.min + 1e-6} onClick={() => onChange(stepZoom(zoom, fitScale, -1))} className={BUTTON}>
        <Minus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
      </button>
      <output className="min-w-[5ch] px-0.5 text-center text-[13px] tabular-nums text-white">
        <span className="sr-only">Zoom </span>
        <span data-testid="quicklook-zoom">{label}</span>
      </output>
      <button type="button" aria-label="Zoom in" aria-keyshortcuts="+" title="Zoom in (+)" disabled={zoom >= limits.max - 1e-6} onClick={() => onChange(stepZoom(zoom, fitScale, 1))} className={BUTTON}>
        <Plus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
      </button>
      {/* Fit and 100 % need the width of a laptop header; below it double click, 0, 1 and Z do the same. */}
      <div className="hidden items-center gap-0.5 lg:flex">
        {DIVIDER}
        <button type="button" aria-pressed={fit} aria-label="Fit to screen" aria-keyshortcuts="0" title="Fit to screen (0)" onClick={() => {
            setChosen('fit');
            onChange(1);
          }}
          className={TEXT_BUTTON}
        >
          Fit
        </button>
        <button type="button" aria-pressed={actual} aria-label="Zoom to 100%, one photo pixel per screen pixel" aria-keyshortcuts="1" title="100%: actual pixels (1)" onClick={() => {
            setChosen('actual');
            onChange(oneToOne(fitScale));
          }}
          className={`${TEXT_BUTTON} tabular-nums`}
        >
          100%
        </button>
      </div>
      {rotate ? (
        <>
          {DIVIDER}
          {rotate}
        </>
      ) : null}
    </div>
  );
}
