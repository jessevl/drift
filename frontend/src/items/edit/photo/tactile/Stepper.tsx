/**
 * @file Stepper.tsx
 * @description A stepper for a value where exact numbers matter (a curve point's input and output, 0 to 255): a minus button, the value (click it to type one) and a plus button. A click is one step and one undo step; holding a button repeats after a moment and the whole hold is one undo step. The buttons are 32 px, 44 px on phones.
 * Used by: the Curve tool's point editor.
 */
import { useEffect, useRef } from 'react';
import { Minus, Plus } from '@/items/icons/lucide';
import { FOCUS } from '../focus';
import { ValueField } from './ValueField';
import { clamp } from './valueMath';

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  onValue: (value: number, transient: boolean) => void;
  onCommit: () => void;
  large?: boolean;
}

const HOLD_DELAY_MS = 380;
const REPEAT_MS = 55;

export function Stepper({ label, value, min, max, step = 1, format, onValue, onCommit, large = false }: StepperProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useRef(value);
  useEffect(() => {
    current.current = value;
  }, [value]);
  const stop = () => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    onCommit();
  };
  useEffect(() => () => void (timer.current !== null && clearTimeout(timer.current)), []);

  const nudge = (dir: 1 | -1, transient: boolean) => {
    const next = clamp(current.current + dir * step, min, max);
    current.current = next;
    onValue(next, transient);
  };
  const hold = (dir: 1 | -1) => (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    nudge(dir, true);
    const repeat = () => {
      nudge(dir, true);
      timer.current = setTimeout(repeat, REPEAT_MS);
    };
    timer.current = setTimeout(repeat, HOLD_DELAY_MS);
  };
  const button = (dir: 1 | -1) => {
    const Glyph = dir < 0 ? Minus : Plus;
    return (
      <button
        type="button"
        aria-label={`${dir < 0 ? 'Decrease' : 'Increase'} ${label}`}
        disabled={dir < 0 ? value <= min : value >= max}
        onPointerDown={hold(dir)}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        // A pointer press already stepped; Enter and Space arrive as a click with no pointer.
        onClick={(e) => e.detail === 0 && nudge(dir, false)}
        className={`flex flex-none items-center justify-center rounded-full border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--hover)] active:bg-[var(--active)] disabled:opacity-40 ${large ? 'h-11 w-11' : 'h-8 w-8'} ${FOCUS}`}
      >
        <Glyph className="h-4 w-4" aria-hidden="true" />
      </button>
    );
  };
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1.5">
      <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink)]">{label}</span>
      {button(-1)}
      <span className="flex w-12 justify-center">
        <ValueField label={label} text={format ? format(value) : String(value)} value={value} moved={false} onValue={(v) => onValue(clamp(Math.round(v / step) * step, min, max), false)} />
      </span>
      {button(1)}
    </div>
  );
}
