/**
 * @file ScrubDial.tsx
 * @description The scrub dial (the ruler of Apple Photos and Lightroom mobile) for one bipolar value: a ruler of ticks slides under a fixed needle, the ticks between rest and the value light up, and the value shows in a bubble over the needle while it moves. Drag it like a slider (a drag to the right raises the value: right is brighter, as the tracks read; the ruler slides under the needle the other way), or scroll sideways on a trackpad (to the left raises it); Shift or Alt makes it ten times finer; at rest it clicks into a soft detent with a small pulse (and a haptic tick on phones that vibrate). Double-click or double-tap resets. It is one slider for the keyboard: the arrows nudge (Shift by ten), PageUp and PageDown move a tenth of the range, Home resets. A gradient strip under the ticks can preview the effect (temperature, tint). Changes are transient once per frame while dragging and one undo step on release; a sideways scroll becomes one step when it pauses.
 * Used by: the Light, Color and Crop tools (desktop) and the phone's one-control-at-a-time bar.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Change } from '../controls';
import type { Recipe } from '../engine/recipe';
import type { SliderDef } from '../tools';
import { trackFor } from './tracks';
import { detentFeedback, useFrameBatch, WHEEL_SETTLE_MS } from './gesture';
import { ValueField } from './ValueField';
import { clamp, detent, dragScale, formatValue, keyValue, rulerTicks, settle } from './valueMath';

type Def = Pick<SliderDef, 'id' | 'label' | 'min' | 'max' | 'step' | 'format' | 'icon' | 'hint'>;

export interface ScrubDialProps {
  def: Def;
  value: number;
  onValue: (value: number, transient: boolean) => void;
  onCommit?: () => void;
  /** Where the detent, Home, a double-click and the lit ticks start from. */
  rest?: number;
  /** A gradient strip under the ticks that previews the effect. */
  track?: string | undefined;
  /** Phone: taller, and the label and value are shown by the bar around it. */
  phone?: boolean;
}

/** The detent's reach either side of rest, in pixels of ruler. */
const DETENT_PX = 7;
/** Two taps this close in time and space are a double-tap. */
const DOUBLE_TAP_MS = 320;

interface Drag {
  x: number;
  raw: number;
  moved: number;
  pointerType: string;
  snapped: boolean;
}

export function ScrubDial({ def, value, onValue, onCommit, rest = 0, track, phone = false }: ScrubDialProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const needle = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(280);
  const [active, setActive] = useState(false);
  const drag = useRef<Drag | null>(null);
  const lastTap = useRef<{ at: number; x: number } | null>(null);
  const wheel = useRef<{ raw: number; timer: ReturnType<typeof setTimeout> | null }>({ raw: value, timer: null });
  const commit = useRef(onCommit);
  useEffect(() => {
    commit.current = onCommit;
  });
  const batch = useFrameBatch<number>((v) => onValue(v, true));

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return undefined;
    const measure = () => el.clientWidth > 0 && setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { minor, major, pxPerUnit } = rulerTicks(def, width);
  const range = { min: def.min, max: def.max, step: def.step };

  // A sideways scroll (trackpad, tilt wheel) turns the dial; it needs a non-passive listener to keep the page still.
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  const { min, max, step } = def;
  useEffect(() => {
    const el = viewport.current;
    if (!el) return undefined;
    const state = wheel.current;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (state.timer === null) state.raw = valueRef.current;
      else clearTimeout(state.timer);
      state.raw = clamp(state.raw - (e.deltaX / pxPerUnit) * dragScale(e), min, max);
      batch.push(settle(detent(state.raw, rest, DETENT_PX / pxPerUnit).value, { min, max, step }, e.shiftKey || e.altKey));
      state.timer = setTimeout(() => {
        state.timer = null;
        batch.flush();
        commit.current?.();
      }, WHEEL_SETTLE_MS);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (state.timer !== null) clearTimeout(state.timer);
      state.timer = null;
      batch.cancel();
    };
  }, [pxPerUnit, rest, batch, min, max, step]);

  const reset = () => onValue(rest, false);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    viewport.current?.focus({ preventScroll: true });
    viewport.current?.setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, raw: value, moved: 0, pointerType: e.pointerType, snapped: Math.abs(value - rest) < 1e-9 };
    setActive(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    d.x = e.clientX;
    d.moved += Math.abs(dx);
    const scale = dragScale(e);
    d.raw = clamp(d.raw + (dx / pxPerUnit) * scale, def.min, def.max);
    const { value: v, snapped } = detent(d.raw, rest, DETENT_PX / pxPerUnit);
    if (snapped && !d.snapped) detentFeedback(d.pointerType, needle.current);
    d.snapped = snapped;
    batch.push(settle(v, range, scale < 1));
  };

  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    setActive(false);
    batch.flush();
    onCommit?.();
    // A double-tap resets on touch (a mouse has dblclick).
    if (d.pointerType !== 'mouse' && d.moved < 6) {
      const prev = lastTap.current;
      if (prev && e.timeStamp - prev.at < DOUBLE_TAP_MS && Math.abs(e.clientX - prev.x) < 24) {
        lastTap.current = null;
        reset();
      } else lastTap.current = { at: e.timeStamp, x: e.clientX };
    }
  };

  const text = formatValue(def, value);
  const moved = Math.abs(value - rest) > 1e-9;
  const span = (def.max - def.min) * pxPerUnit;
  const x = (v: number) => (clamp(v, def.min, def.max) - def.min) * pxPerUnit;
  const lo = Math.min(x(value), x(rest));
  const hi = Math.max(x(value), x(rest));
  const minorPx = minor * pxPerUnit;
  const majorPx = major * pxPerUnit;
  const tall = phone ? 24 : 18;
  const short = phone ? 12 : 9;
  // Two layers of 1 px lines: majors every fifth tick, full height; minors shorter, centred on the same line.
  const ticks = (major: string, minor: string, offset: number): CSSProperties => ({
    backgroundImage: `linear-gradient(to right, ${major} 0 1px, transparent 1px), linear-gradient(to right, ${minor} 0 1px, transparent 1px)`,
    backgroundSize: `${majorPx}px ${tall}px, ${minorPx}px ${short}px`,
    backgroundRepeat: 'repeat-x',
    backgroundPosition: `${offset}px center, ${offset}px center`,
    height: tall,
  });
  const Glyph = def.icon;
  const labelId = `${def.id}-label`;

  return (
    <div className={`flex flex-col gap-1 ${phone ? '' : 'rounded-[var(--radius-tab)] px-2 py-1.5 transition-colors duration-[var(--dur-instant)] hover:bg-[var(--hover)] focus-within:bg-[var(--hover)]'}`} data-dial={def.id}>
      <div className={phone ? 'sr-only' : 'flex items-center gap-2 text-[13px]'}>
        {Glyph ? <Glyph className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" /> : null}
        <span id={labelId} className="min-w-0 flex-1 truncate text-[var(--ink)]">
          {def.label}
        </span>
        {!phone ? <ValueField label={def.label} text={text} value={value} moved={moved} onValue={(v) => onValue(settle(v, range), false)} /> : null}
      </div>
      <div
        ref={viewport}
        role="slider"
        tabIndex={0}
        id={def.id}
        aria-labelledby={labelId}
        aria-valuemin={def.min}
        aria-valuemax={def.max}
        aria-valuenow={value}
        aria-valuetext={text}
        aria-describedby={def.hint && !phone ? `${def.id}-hint` : undefined}
        title="Drag or scroll sideways; Shift or Alt for fine steps. Double-click to reset"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => drag.current === null && reset()}
        onKeyDown={(e) => {
          const v = keyValue(e.key, e, range, value, rest);
          if (v === null) return;
          e.preventDefault();
          e.stopPropagation();
          onValue(v, false);
        }}
        className={`group relative cursor-ew-resize touch-none select-none overflow-hidden rounded-[var(--radius-tab)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${phone ? 'h-[60px]' : 'h-12 bg-[var(--paper-2)]'}`}
      >
        <div aria-hidden="true" className="absolute inset-0" style={{ maskImage: 'linear-gradient(to right, transparent, black 22%, black 78%, transparent)' }}>
          <div
            className={`absolute inset-y-0 left-0 ${active ? '' : 'transition-transform duration-[var(--dur-quick)] ease-[var(--ease-out)]'}`}
            style={{ width: span + 1, transform: `translate3d(${width / 2 - x(value)}px, 0, 0)`, willChange: 'transform' }}
          >
            {track ? <span className="absolute inset-x-0 bottom-1 h-1 rounded-full" style={{ background: track }} /> : null}
            <span className="absolute inset-x-0 top-1/2 -translate-y-1/2" style={ticks('var(--ink-2)', 'var(--ink-3)', 0)} />
            <span className="absolute top-1/2 -translate-y-1/2" style={{ ...ticks('var(--ink)', 'var(--ink)', -lo), left: lo, width: hi - lo + 1 }} />
            <span className="absolute top-1.5 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-[var(--ink-2)]" style={{ left: x(rest) + 0.5 }} />
          </div>
        </div>
        <span ref={needle} aria-hidden="true" className={`absolute left-1/2 top-1.5 bottom-1.5 w-0.5 -translate-x-1/2 rounded-full bg-[var(--ink)] shadow-[var(--shadow-pill)]`} />
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute left-1/2 top-0.5 -translate-x-1/2 rounded-full bg-[var(--paper)] px-1.5 font-mono text-[11px] font-semibold tabular-nums leading-4 text-[var(--ink)] shadow-[var(--shadow-pill)] transition-opacity duration-[var(--dur-quick)] ${active ? 'opacity-100' : 'opacity-0 group-focus-visible:opacity-100'}`}
        >
          {text}
        </span>
      </div>
      {def.hint && !phone ? (
        <p id={`${def.id}-hint`} className="m-0 text-[11.5px] leading-4 text-[var(--ink-2)]">
          {def.hint}
        </p>
      ) : null}
    </div>
  );
}

interface DialRowProps {
  def: SliderDef;
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  /** A gradient other than the one the slider's id gives. */
  track?: string;
  phone?: boolean;
}

/** A scrub dial bound to a value of the recipe, with the track its id gives (temperature, tint, exposure). */
export function DialRow({ def, recipe, onChange, onCommit, track, phone = false }: DialRowProps) {
  return <ScrubDial def={def} value={def.get(recipe)} rest={def.rest ?? 0} track={track ?? trackFor(def.id)} onValue={(v, transient) => onChange(def.set(recipe, v), transient)} onCommit={onCommit} phone={phone} />;
}
