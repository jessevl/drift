/**
 * @file Slider.tsx
 * @description The editor's slider row: icon, label, a value readout that can be clicked to type a number, and a track that previews what it does (temperature blue to yellow, saturation grey to colour, tone dark to light) or, for amounts, a plain track filled from the rest point. The part between rest and the value is drawn at full strength, so a bipolar value fills from the centre. A press jumps to the pointer and the drag follows it; Shift or Alt makes the drag ten times finer; near rest it clicks into a soft detent. Changes are transient once per animation frame while dragging and become one undo step on release. A native range input stays underneath for the keyboard and assistive technology: the arrows nudge (Shift by ten), PageUp and PageDown move a tenth of the range, Home and a double-click reset.
 * Used by: every tool of the photo editor through controls.tsx (desktop panel and phone sheet).
 */
import { useRef, useState, type CSSProperties } from 'react';
import type { Change } from '../controls';
import type { Recipe } from '../engine/recipe';
import type { SliderDef } from '../tools';
import { detentFeedback, useFrameBatch } from './gesture';
import { trackFor } from './tracks';
import { ValueField } from './ValueField';
import { clamp, detent, dragScale, formatValue, fraction, keyValue, settle } from './valueMath';

type Def = Pick<SliderDef, 'id' | 'label' | 'min' | 'max' | 'step' | 'format' | 'icon' | 'hint'>;

/** The detent's reach on the track, in pixels either side of rest. */
const DETENT_PX = 5;

interface RangeRowProps {
  /** The slider's id, label, range, step, format, icon and hint (its get and set are not used). */
  def: Def;
  value: number;
  onValue: (value: number, transient: boolean) => void;
  onCommit?: () => void;
  /** Phone layout: a taller target. */
  stacked?: boolean;
  /** Where Reset, Home and a double-click put it, and the point the fill starts from. */
  resetTo?: number;
  /** A gradient for the track instead of the one its id gives (a grading wheel's own hue). */
  track?: string;
}

interface Drag {
  x: number;
  /** The value before the detent and rounding, so a drag can pull out of the detent. */
  raw: number;
  pxPerUnit: number;
  pointerType: string;
  snapped: boolean;
}

/** A labelled slider for any value (the recipe's, or a tool setting such as the brush size). */
export function RangeRow({ def, value, onValue, onCommit, stacked = false, resetTo = 0, track }: RangeRowProps) {
  const dragging = useRef(false);
  const drag = useRef<Drag | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(false);
  // Delivered through the newest onValue, so a value sent on the next frame uses the newest recipe.
  const batch = useFrameBatch<number>((v) => onValue(v, true));

  const set = (v: number, transient: boolean) => onValue(clamp(Number(v.toFixed(4)), def.min, def.max), transient);
  const end = () => {
    batch.flush();
    drag.current = null;
    setActive(false);
    if (!dragging.current) return;
    dragging.current = false;
    onCommit?.();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragging.current = true;
    const rect = area.current?.getBoundingClientRect();
    // Nothing to measure (not laid out): the native input reports the change.
    if (!rect || rect.width <= 0) return;
    e.preventDefault();
    area.current?.setPointerCapture?.(e.pointerId);
    input.current?.focus({ preventScroll: true });
    const pxPerUnit = rect.width / Math.max(1e-9, def.max - def.min);
    const fine = dragScale(e) < 1;
    const raw = fine ? value : def.min + (e.clientX - rect.left) / pxPerUnit;
    drag.current = { x: e.clientX, raw, pxPerUnit, pointerType: e.pointerType, snapped: false };
    setActive(true);
    move(raw, fine);
  };

  const move = (raw: number, fine: boolean) => {
    const d = drag.current;
    if (!d) return;
    const { value: v, snapped } = detent(raw, resetTo, DETENT_PX / d.pxPerUnit);
    if (snapped && !d.snapped) detentFeedback(d.pointerType, thumb.current);
    d.snapped = snapped;
    batch.push(settle(v, def, fine));
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const scale = dragScale(e);
    d.raw = clamp(d.raw + ((e.clientX - d.x) / d.pxPerUnit) * scale, def.min, def.max);
    d.x = e.clientX;
    move(d.raw, scale < 1);
  };

  const moved = Math.abs(value - resetTo) > 1e-9;
  const Glyph = def.icon;
  const preview = track ?? trackFor(def.id);
  const at = fraction(value, def) * 100;
  const restAt = fraction(resetTo, def) * 100;
  const lo = Math.min(at, restAt);
  const hi = Math.max(at, restAt);
  const text = formatValue(def, value);
  return (
    <div className="flex flex-col gap-0.5 rounded-[var(--radius-tab)] px-2 py-1.5 transition-colors duration-[var(--dur-instant)] hover:bg-[var(--hover)] focus-within:bg-[var(--hover)]" data-slider={def.id}>
      <div className="flex items-center gap-2 text-[13px]">
        {Glyph ? <Glyph className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" /> : null}
        <label htmlFor={def.id} className="min-w-0 flex-1 truncate text-[var(--ink)]">
          {def.label}
        </label>
        <ValueField label={def.label} text={text} value={value} moved={moved} onValue={(v) => set(v, false)} />
      </div>
      <div
        ref={area}
        className={`relative cursor-pointer touch-none select-none ${stacked ? 'h-9' : 'h-6'}`}
        title="Drag; Shift or Alt for fine steps. Double-click to reset"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={() => drag.current && end()}
        onDoubleClick={() => set(resetTo, false)}
      >
        {preview ? (
          <>
            <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full opacity-50" style={{ background: preview }} />
            <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full" style={{ background: preview, clipPath: `inset(0 ${100 - hi}% 0 ${lo}%)` }} />
          </>
        ) : (
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full"
            style={{ background: `linear-gradient(to right, var(--line-2) ${lo}%, var(--coral) ${lo}% ${hi}%, var(--line-2) ${hi}%)` }}
          />
        )}
        {restAt > 0 && restAt < 100 ? <span aria-hidden="true" className="absolute top-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-[var(--ink-3)]" style={{ left: `${restAt}%` }} /> : null}
        <input
          ref={input}
          id={def.id}
          type="range"
          min={def.min}
          max={def.max}
          step={def.step}
          value={value}
          aria-valuetext={text}
          aria-describedby={def.hint ? `${def.id}-hint` : undefined}
          onBlur={end}
          onChange={(e) => set(Number(e.target.value), dragging.current)}
          onKeyDown={(e) => {
            const v = keyValue(e.key, e, def, value, resetTo);
            if (v === null) return;
            e.preventDefault();
            set(v, false);
          }}
          className="peer pointer-events-none absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
        <span
          ref={thumb}
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 -ml-2 -mt-2 h-4 w-4 rounded-full border-2 border-[var(--paper)] bg-[var(--ink)] shadow-[var(--shadow-pill)] transition-transform duration-[var(--dur-instant)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--focus-ring)] peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-[var(--paper)] ${active ? 'scale-125' : ''}`}
          style={{ left: `${at}%` } as CSSProperties}
        />
      </div>
      {def.hint ? (
        <p id={`${def.id}-hint`} className="m-0 text-[11.5px] leading-4 text-[var(--ink-2)]">
          {def.hint}
        </p>
      ) : null}
    </div>
  );
}

interface SliderRowProps {
  def: SliderDef;
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  /** Phone layout: a taller slider. */
  stacked?: boolean;
  /** A value other than the slider's rest (0 unless it says) that double-click returns to. */
  resetTo?: number;
  track?: string;
}

/** A slider bound to a value of the recipe. */
export function SliderRow({ def, recipe, onChange, onCommit, stacked = false, resetTo = def.rest ?? 0, track }: SliderRowProps) {
  return <RangeRow def={def} value={def.get(recipe)} onValue={(v, transient) => onChange(def.set(recipe, v), transient)} onCommit={onCommit} stacked={stacked} resetTo={resetTo} track={track} />;
}
