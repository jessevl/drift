/**
 * @file Segmented.tsx
 * @description A segmented control for a few discrete choices (the profile, the curve's channel, what a targeted drag changes): a recessed `--paper-3` track with the chosen segment raised on `--paper`. It is a radio group: one tab stop, the arrow keys, Home and End move the choice. A segment can carry an icon or a small drawn mark (a channel's colour).
 * Used by: the Color tool (profile, mixer), the Curve tool, the phone's Color tool.
 */
import { useRef, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
import { FOCUS } from '../focus';

export interface Segment<T extends string> {
  id: T;
  label: string;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }> | undefined;
  /** Drawn before the label instead of an icon. */
  mark?: ReactNode;
}

interface SegmentedProps<T extends string> {
  label: string;
  options: Segment<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Phone: 44 px segments. */
  large?: boolean;
}

export function Segmented<T extends string>({ label, options, value, onChange, large = false }: SegmentedProps<T>) {
  const group = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const at = options.findIndex((o) => o.id === value);
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    const o = options[(next + options.length) % options.length];
    if (!o) return;
    onChange(o.id);
    group.current?.querySelector<HTMLElement>(`[data-segment="${o.id}"]`)?.focus();
  };
  return (
    <div ref={group} role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className="flex gap-0.5 rounded-[var(--radius-track)] bg-[var(--paper-3)] p-[3px]">
      {options.map((o) => {
        const on = o.id === value;
        const Glyph = o.icon;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-segment={o.id}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.id)}
            className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-tab)] px-2 text-[13px] transition-colors duration-[var(--dur-instant)] ${large ? 'h-11' : 'h-8'} ${FOCUS} ${
              on ? 'bg-[var(--paper)] font-semibold text-[var(--ink)] shadow-[var(--shadow-pill)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            {o.mark ?? (Glyph ? <Glyph className="h-4 w-4 flex-none" aria-hidden="true" /> : null)}
            <span className="truncate">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
