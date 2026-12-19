/**
 * @file styleTiles.tsx
 * @description The tiles of the style and arrange panel: one 34 px button per choice (44 px on a phone), with the choice drawn on it (fill pattern, stroke weight and dash, sloppiness, corner, layer order, alignment, text alignment, arrowheads) and its name as tooltip and accessible label. The current choice has a coral ring. Drawings are 24 px line art in `currentColor`.
 *
 * Used by: StylePanel.
 */
import type { ReactNode } from 'react';
import { focusRing } from './styles';

/** One choice. `on` marks the current value of its control. */
export function Tile({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onClick}
      className={`flex h-[34px] max-md:h-11 min-w-0 items-center justify-center rounded-[var(--radius-tree)] ${focusRing} ${
        on ? 'bg-[var(--paper)] text-[var(--coral-ink)] shadow-[inset_0_0_0_1.5px_var(--coral)]' : 'bg-[var(--paper-2)] text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'
      }`}
    >
      {children}
    </button>
  );
}

/** A 24 px drawing; the caller passes its paths. */
export function Draw({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const SQUARE = <rect x="4" y="4" width="16" height="16" rx="4" strokeWidth="1.6" />;

/** The fill patterns, as tiles: none, hatched, cross-hatched, solid. */
export const FillGlyph = ({ pattern }: { pattern: 'none' | 'hachure' | 'cross-hatch' | 'solid' }) => (
  <Draw>
    {pattern === 'solid' ? <rect x="4" y="4" width="16" height="16" rx="4" fill="currentColor" fillOpacity=".35" strokeWidth="1.6" /> : SQUARE}
    {pattern === 'none' ? <path d="M5 19 19 5" strokeWidth="1.6" className="stroke-[var(--ink-3)]" /> : null}
    {pattern === 'hachure' || pattern === 'cross-hatch' ? <path d="M4 12 12 4M4 20 20 4M12 20l8-8" strokeWidth="1.3" /> : null}
    {pattern === 'cross-hatch' ? <path d="M4 12l8 8M4 4l16 16M12 4l8 8" strokeWidth="1" /> : null}
  </Draw>
);

/** A horizontal stroke of a given weight, optionally dashed or dotted. */
export const LineGlyph = ({ weight, dash }: { weight: number; dash?: 'dashed' | 'dotted' }) => (
  <Draw size={22}>
    <path d="M4 12h16" strokeWidth={weight} strokeDasharray={dash === 'dashed' ? '4 3' : dash === 'dotted' ? '.1 4' : undefined} />
  </Draw>
);

/** How rough the line is: a clean stroke, a doubled one, a wobbling one. */
export const RoughGlyph = ({ level }: { level: number }) => (
  <Draw size={22}>
    {level >= 2 ? <path d="M4 15c2-2 3-6 6-5s3 3 5 1 3-1 5 0" strokeWidth="1.6" /> : <path d="M4 15c4-6 8-6 16-4" strokeWidth={level === 1 ? 1.3 : 1.6} />}
    {level === 1 ? <path d="M4.5 16c4-6.5 8-5.5 15.5-3.5" strokeWidth="1.3" /> : null}
  </Draw>
);

export const EdgeGlyph = ({ round }: { round: boolean }) => (
  <Draw>
    <path d={round ? 'M5 19v-8a6 6 0 0 1 6-6h8' : 'M5 19V5h14'} strokeWidth="1.8" />
  </Draw>
);

export type LayerKind = 'back' | 'backward' | 'forward' | 'front';

/** Layer order: a sheet on a sheet, with arrows for how far it moves. */
export const LayerGlyph = ({ kind }: { kind: LayerKind }) => (
  <Draw>
    {kind === 'back' ? <path d="M12 3v6M9.5 6.5 12 9l2.5-2.5" strokeWidth="1.5" /> : null}
    {kind === 'back' ? <rect x="7" y="11" width="12" height="9" rx="2.5" strokeWidth="1.5" /> : null}
    {kind === 'backward' ? <path d="M12 5v10M8.5 11.5 12 15l3.5-3.5M6 19h12" strokeWidth="1.6" /> : null}
    {kind === 'forward' ? <path d="M12 19V9M8.5 12.5 12 9l3.5 3.5M6 5h12" strokeWidth="1.6" /> : null}
    {kind === 'front' ? <path d="M12 21v-9M8.5 15.5 12 12l3.5 3.5M6 4h12M6 8h12" strokeWidth="1.6" /> : null}
  </Draw>
);

export type AlignKind = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

const ALIGN_BARS: Record<AlignKind, { rule: string; bars: readonly [number, number, number, number][] }> = {
  left: { rule: 'M4 3v18', bars: [[7, 6, 12, 4], [7, 14, 7, 4]] },
  centerX: { rule: 'M12 3v18', bars: [[5, 6, 14, 4], [8, 14, 8, 4]] },
  right: { rule: 'M20 3v18', bars: [[5, 6, 12, 4], [10, 14, 7, 4]] },
  top: { rule: 'M3 4h18', bars: [[6, 7, 4, 12], [14, 7, 4, 7]] },
  centerY: { rule: 'M3 12h18', bars: [[6, 5, 4, 14], [14, 8, 4, 8]] },
  bottom: { rule: 'M3 20h18', bars: [[6, 5, 4, 12], [14, 10, 4, 7]] },
};

/** Align: the line the sheets line up on, and two sheets. */
export const AlignGlyph = ({ kind }: { kind: AlignKind }) => (
  <Draw>
    <path d={ALIGN_BARS[kind].rule} strokeWidth="1.6" />
    {ALIGN_BARS[kind].bars.map(([x, y, w, h]) => (
      <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx="1.5" fill="currentColor" fillOpacity=".4" strokeWidth="0" />
    ))}
  </Draw>
);

/** Paragraph alignment: three lines hung from the left, the middle or the right. */
export const TextAlignGlyph = ({ align }: { align: 'left' | 'center' | 'right' }) => {
  const x = (width: number): number => (align === 'left' ? 4 : align === 'right' ? 20 - width : 12 - width / 2);
  return (
    <Draw>
      {[[6, 16], [12, 10], [18, 13]].map(([y, width]) => (
        <path key={y} d={`M${x(width ?? 0)} ${y}h${width}`} strokeWidth="1.8" />
      ))}
    </Draw>
  );
};

/** How an arrow runs: straight, curved or routed with corners. */
export const ArrowTypeGlyph = ({ type }: { type: 'sharp' | 'round' | 'elbow' }) => (
  <Draw>
    <path d={type === 'sharp' ? 'M4.5 19 19 5' : type === 'round' ? 'M4.5 19c0-8 5-12 14-14' : 'M4 19.5h7.5V5.5H19'} strokeWidth="1.7" />
    <path d={type === 'elbow' ? 'm15.8 2.3 3.2 3.2-3.2 3.2' : 'M11.5 4.5h8v8'} strokeWidth="1.7" />
  </Draw>
);

/** An arrowhead at the right end of a short line; the start head is the same drawing mirrored. */
export const HeadGlyph = ({ head, mirrored }: { head: string | null; mirrored?: boolean }) => (
  <Draw size={22}>
    <g transform={mirrored ? 'translate(24 0) scale(-1 1)' : undefined}>
      <path d="M3 12h14" strokeWidth="1.7" />
      {head === 'arrow' ? <path d="m14 8 5 4-5 4" strokeWidth="1.7" /> : null}
      {head === 'triangle' ? <path d="m14 8 6 4-6 4Z" fill="currentColor" strokeWidth="1.4" /> : null}
      {head === 'bar' ? <path d="M19 7.5v9" strokeWidth="1.9" /> : null}
      {head === 'dot' ? <circle cx="18.5" cy="12" r="2.4" fill="currentColor" strokeWidth="0" /> : null}
    </g>
  </Draw>
);
