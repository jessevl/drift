/**
 * @file CoverBand.tsx
 * @description The cover strip at the top of a page: its image or colored waves (soft coral ones by default), with the buttons that change it, reposition an image and the image's attribution.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageHero.tsx (the cover part)
 *
 * The title row starts 24 px under the band and the icon never overlaps it. Change and Reposition are buttons in the band's corner that show on hover and focus (and always on touch); Add cover is in the page's "..." menu.
 * Reposition drags the image vertically (or arrow keys) and Save position stores the focal point as the cover's `offsetY`; waves have nothing to move.
 * Used by: PageBody.
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useAssetUrl } from '@/editor/assets';
import { clampOffset, DEFAULT_WAVES, wavePalette, type Cover, type WavePalette } from '@/items/cover';

interface CoverBandProps {
  cover: Cover | null;
  /** Opens the cover picker. */
  onChange: () => void;
  /** Saves the image's new focal offset (percent from the top). */
  onReposition: (offsetY: number) => void;
}

/** Two soft wave layers over a tint of the palette; also the picker's thumbnails. */
export function Waves({ palette }: { palette: WavePalette }) {
  return (
    <div className="absolute inset-0" style={{ background: `color-mix(in srgb, ${palette.back} 22%, var(--paper-2))` }}>
      <svg viewBox="0 0 1000 150" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true" className="absolute inset-0">
        <path d="M0 110 C200 70 320 120 520 86 S860 60 1000 92 V150 H0Z" fill={palette.back} opacity="0.75" />
        <path d="M0 130 C240 104 420 138 640 116 S900 104 1000 120 V150 H0Z" fill={palette.front} opacity="0.6" />
      </svg>
    </div>
  );
}

const BUTTON =
  'flex h-8 items-center rounded-full bg-[var(--paper)]/90 px-3 text-[12.5px] font-medium text-[var(--ink)] outline-none transition-opacity duration-[var(--dur-quick)] hover:bg-[var(--paper)] focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] max-md:h-11';
const HOVER_BUTTON = `${BUTTON} opacity-0 group-hover/cover:opacity-100 max-md:opacity-100`;

export function CoverBand({ cover, onChange, onReposition }: CoverBandProps) {
  const imageUrl = useAssetUrl(cover?.kind === 'image' ? cover.src : null);
  const saved = cover?.kind === 'image' ? (cover.offsetY ?? 50) : 50;
  // null = not repositioning; otherwise the draft offset while the image is being dragged.
  const [draft, setDraft] = useState<number | null>(null);
  const drag = useRef<{ y: number; start: number } | null>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  const offset = draft ?? saved;
  const moving = draft !== null;

  // Dragging down shows more of the top, so the focal point moves up by the pointer's share of the band height.
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!moving || (e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, start: offset };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const height = bandRef.current?.clientHeight || 176;
    setDraft(clampOffset(d.start - ((e.clientY - d.y) / height) * 100));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!moving) return;
    const step = e.key === 'ArrowUp' ? -5 : e.key === 'ArrowDown' ? 5 : 0;
    if (step === 0) return;
    e.preventDefault();
    setDraft(clampOffset(offset + step));
  };

  return (
    <div
      ref={bandRef}
      data-testid="page-cover"
      className={`group/cover relative h-[176px] flex-shrink-0 overflow-hidden bg-[var(--paper-2)] ${moving ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={onKeyDown}
      {...(moving ? { role: 'group', 'aria-label': 'Drag the image to reposition it', tabIndex: 0 } : {})}
    >
      {cover?.kind === 'image' && imageUrl ? <img src={imageUrl} alt="" draggable={false} className="absolute inset-0 h-full w-full select-none object-cover" style={{ objectPosition: `50% ${offset}%` }} /> : null}
      {!cover || cover.kind === 'waves' ? <Waves palette={(cover?.kind === 'waves' ? wavePalette(cover.value) : undefined) ?? DEFAULT_WAVES} /> : null}
      {cover?.kind === 'image' && cover.attribution && !moving ? <p className="absolute bottom-3 left-3 rounded-full bg-[var(--paper)]/80 px-2 py-0.5 text-[11px] text-[var(--ink-2)]">{cover.attribution}</p> : null}
      <div className="absolute bottom-3 right-3 flex gap-2">
        {moving ? (
          <>
            <button type="button" className={BUTTON} onClick={() => { setDraft(null); drag.current = null; }}>Cancel</button>
            <button type="button" className={BUTTON} onClick={() => { onReposition(offset); setDraft(null); }}>Save position</button>
          </>
        ) : (
          <>
            {cover?.kind === 'image' ? <button type="button" onClick={() => setDraft(saved)} className={HOVER_BUTTON}>Reposition</button> : null}
            <button type="button" onClick={onChange} className={HOVER_BUTTON}>Change cover</button>
          </>
        )}
      </div>
    </div>
  );
}
