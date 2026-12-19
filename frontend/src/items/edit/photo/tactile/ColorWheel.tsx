/**
 * @file ColorWheel.tsx
 * @description A colour grading wheel: a disc of hues fading to grey at the centre with a puck for the chosen colour; the angle is the hue and the distance from the centre the strength. Press anywhere to bring the puck there and drag; Shift keeps the hue and changes only the strength, Alt makes the drag four times finer; double-click resets. The puck is one keyboard stop: left and right turn the hue, up and down change the strength (Shift by ten), Home resets. Also the small wheel drawn on the range buttons, which shows where each puck sits.
 * Used by: the grading section of the Color tool.
 */
import { useRef, useState } from 'react';
import { swatch } from './tracks';
import { useFrameBatch } from './gesture';
import { constrainToHue, pointOf, polarOf, wheelGradient, wheelKey, type HueStrength } from './wheelMath';

interface ColorWheelProps {
  /** The range it colours ("Shadows"). */
  label: string;
  value: HueStrength;
  onValue: (value: HueStrength, transient: boolean) => void;
  onCommit: () => void;
  size?: number;
}

interface Drag {
  /** The pointer's start and the puck's offset from the centre when the drag began. */
  x: number;
  y: number;
  px: number;
  py: number;
  hue: number;
}

/** The puck's colour: the hue at a strength that reads on the disc. */
const puckColor = (v: HueStrength) => swatch(0.72, (v.c / 100) * 0.16, v.h);

export function ColorWheel({ label, value, onValue, onCommit, size = 168 }: ColorWheelProps) {
  const disc = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [active, setActive] = useState(false);
  const batch = useFrameBatch<HueStrength>((v) => onValue(v, true));
  const radius = size / 2;
  const puck = pointOf(value, radius);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = disc.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    e.preventDefault();
    disc.current?.setPointerCapture?.(e.pointerId);
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const onPuck = Math.hypot(e.clientX - (cx + puck.x), e.clientY - (cy + puck.y)) < 16;
    // On the puck the drag carries it from where it is; elsewhere the puck jumps under the pointer.
    const px = onPuck ? puck.x : e.clientX - cx;
    const py = onPuck ? puck.y : e.clientY - cy;
    drag.current = { x: e.clientX, y: e.clientY, px, py, hue: onPuck ? value.h : polarOf(px, py, radius).h };
    setActive(true);
    (e.currentTarget.querySelector('[role="slider"]') as HTMLElement | null)?.focus({ preventScroll: true });
    if (!onPuck) batch.push(polarOf(px, py, radius));
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const k = e.altKey ? 0.25 : 1;
    d.px += (e.clientX - d.x) * k;
    d.py += (e.clientY - d.y) * k;
    d.x = e.clientX;
    d.y = e.clientY;
    batch.push(e.shiftKey ? constrainToHue(d.px, d.py, radius, d.hue) : polarOf(d.px, d.py, radius));
  };

  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    setActive(false);
    batch.flush();
    onCommit();
  };

  return (
    <div
      ref={disc}
      className="relative flex-none cursor-crosshair touch-none select-none rounded-full"
      style={{ width: size, height: size, background: wheelGradient() }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onValue({ h: 0, c: 0 }, false)}
      title="Drag the puck; Shift keeps the hue, Alt is finer. Double-click to reset"
    >
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset ring-[var(--line-2)]" />
      <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--ink-3)]" />
      <span
        role="slider"
        tabIndex={0}
        aria-label={`${label} colour`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value.c}
        aria-valuetext={value.c === 0 ? 'No colour' : `Hue ${value.h}°, strength ${value.c}`}
        onKeyDown={(e) => {
          const next = wheelKey(e.key, e, value);
          if (!next) return;
          e.preventDefault();
          e.stopPropagation();
          onValue(next, false);
        }}
        className={`absolute -ml-[11px] -mt-[11px] h-[22px] w-[22px] cursor-grab rounded-full border-[3px] border-[var(--paper)] shadow-[var(--shadow-pill)] outline-none transition-[scale] duration-[var(--dur-instant)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--paper)] ${active ? 'scale-125 cursor-grabbing' : ''}`}
        style={{ left: radius + puck.x, top: radius + puck.y, background: puckColor(value) }}
      />
    </div>
  );
}

/** A small wheel with its puck, drawn on the buttons that choose a range. */
export function MiniWheel({ value, size = 34 }: { value: HueStrength; size?: number }) {
  const p = pointOf(value, size / 2 - 3);
  return (
    <span aria-hidden="true" className="relative block flex-none rounded-full opacity-90" style={{ width: size, height: size, background: wheelGradient(0.7, 0.11) }}>
      <span className="absolute inset-0 rounded-full ring-1 ring-inset ring-[var(--line-2)]" />
      <span className="absolute -ml-1 -mt-1 h-2 w-2 rounded-full border border-[var(--paper)] bg-[var(--ink)]" style={{ left: size / 2 + p.x, top: size / 2 + p.y }} />
    </span>
  );
}
