/**
 * @file HistogramView.tsx
 * @description The histogram of the edited picture (red, green, blue and luma) with the camera facts under it, described in words for screen readers, and the toggle that marks clipped highlights and shadows on the photo (J).
 * Used by: the tool panel (the tools that change tones and colors).
 */
import { AlertTriangle } from '@/items/icons/lucide';
import { FOCUS } from './focus';
import { clippedShare, histogramPath, type Histogram } from './histogram';

const W = 300;
const H = 72;

function describe(h: Histogram | null): string {
  if (!h) return 'Histogram';
  const { low, high } = clippedShare(h);
  const clip = [low > 0.005 ? 'some shadows clipped' : '', high > 0.005 ? 'some highlights clipped' : ''].filter(Boolean);
  return `Histogram${clip.length ? `: ${clip.join(', ')}` : ': nothing clipped'}`;
}

export function HistogramView({ histogram, facts, clipping, onClipping }: { histogram: Histogram | null; facts: string[]; clipping: boolean; onClipping: () => void }) {
  const peak = histogram ? Math.max(...histogram.r, ...histogram.g, ...histogram.b) : 1;
  return (
    <figure className="relative m-0 flex flex-col gap-1.5 px-1">
      <button
        type="button"
        aria-pressed={clipping}
        aria-label="Show clipping"
        title="Mark clipped highlights and shadows on the photo (J)"
        onClick={onClipping}
        className={`absolute right-2.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full ${FOCUS} ${clipping ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'}`}
      >
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
      </button>
      <svg role="img" aria-label={describe(histogram)} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[72px] w-full rounded-[12px] bg-[var(--paper-2)]">
        {histogram ? (
          <g>
            <path d={histogramPath(histogram.b, peak, W, H)} fill="oklch(0.62 0.13 255 / 0.45)" />
            <path d={histogramPath(histogram.g, peak, W, H)} fill="oklch(0.66 0.13 145 / 0.4)" />
            <path d={histogramPath(histogram.r, peak, W, H)} fill="oklch(0.64 0.15 30 / 0.4)" />
            <path d={histogramPath(histogram.luma, peak, W, H)} fill="none" stroke="var(--ink-2)" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
          </g>
        ) : null}
      </svg>
      {facts.length > 0 ? (
        <figcaption className="flex justify-between font-mono text-[11.5px] text-[var(--ink-2)]">
          {facts.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </figcaption>
      ) : null}
    </figure>
  );
}
