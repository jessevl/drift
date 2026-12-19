/**
 * @file controls.tsx
 * @description The editor's small controls. The slider row (tactile/Slider.tsx, re-exported here so every tool imports its controls from one place). A group of controls under a kicker with its own Reset, a switch row, a pill choice row (with icons), an outlined action button, and the key caps of hints.
 * Used by: every tool of the photo editor (desktop panel and phone sheet).
 */
import type { ComponentType, ReactNode } from 'react';
import { RotateCcw } from '@/items/icons/lucide';
import type { Recipe } from './engine/recipe';
import { FOCUS } from './focus';

/** A change from a control; `transient` while a drag is still going (it becomes one undo step when it ends). */
export type Change = (recipe: Recipe, transient?: boolean) => void;

export { RangeRow, SliderRow } from './tactile/Slider';

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>;

/** A small Reset with its icon; disabled while there is nothing to reset. */
export function ResetButton({ label, onReset }: { label: string; onReset?: (() => void) | undefined }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={!onReset}
      onClick={onReset}
      className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-xs text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] disabled:pointer-events-none disabled:opacity-40 ${FOCUS}`}
    >
      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
      Reset
    </button>
  );
}

/** Controls under a kicker, with a Reset for just them. */
export function Group({ title, onReset, resettable = true, children }: { title: string; onReset?: (() => void) | undefined; resettable?: boolean; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-0.5">
      <div className="flex min-h-8 items-center justify-between pl-2">
        <h3 className="m-0 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">{title}</h3>
        {resettable ? <ResetButton label={`Reset ${title}`} onReset={onReset} /> : null}
      </div>
      {children}
    </section>
  );
}

export function SwitchRow({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label htmlFor={id} className="flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-[12px] px-2 py-1.5 text-[13px] hover:bg-[var(--hover)]">
      <span className="flex flex-col">
        <span className="text-[var(--ink)]">{label}</span>
        {hint ? <span className="text-[11.5px] leading-4 text-[var(--ink-2)]">{hint}</span> : null}
      </span>
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className={`h-4 w-4 flex-none cursor-pointer accent-[var(--coral)] ${FOCUS}`} />
    </label>
  );
}

export interface ChipOption<T extends string> {
  id: T;
  label: string;
  icon?: Icon | undefined;
  /** Drawn before the label instead of an icon (a crop ratio's shape). */
  glyph?: ReactNode;
}

/** A row of pill buttons, one pressed or none (crop ratios, heal or clone). */
export function Chips<T extends string>({ label, options, value, onChange, wrap = false }: { label: string; options: ChipOption<T>[]; value: T | null; onChange: (id: T) => void; wrap?: boolean }) {
  return (
    <div role="group" aria-label={label} className={`flex gap-1.5 pb-0.5 ${wrap ? 'flex-wrap' : 'overflow-x-auto'}`}>
      {options.map((o) => {
        const Glyph = o.icon;
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={o.id === value}
            onClick={() => onChange(o.id)}
            className={`flex h-9 flex-none items-center gap-1.5 rounded-full px-3 text-[13px] ${FOCUS} ${
              o.id === value ? 'bg-[var(--coral-soft)] font-semibold text-[var(--coral-ink)] ring-1 ring-inset ring-[var(--coral-line)]' : 'border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--hover)]'
            }`}
          >
            {o.glyph ?? (Glyph ? <Glyph className="h-4 w-4" aria-hidden="true" /> : null)}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** An outlined button with an icon and a label (Auto, Pick a neutral spot, Rotate left). */
export function ActionButton({ icon: Glyph, label, onClick, pressed, disabled, title }: { icon?: Icon; label: string; onClick: () => void; pressed?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      disabled={disabled}
      title={title}
      className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] disabled:opacity-40 ${FOCUS} ${
        pressed ? 'border-[var(--coral-line)] bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--hover)]'
      }`}
    >
      {Glyph ? <Glyph className="h-4 w-4" aria-hidden="true" /> : null}
      {label}
    </button>
  );
}

/** A short instruction for a tool that works on the photo ("Click a spot on the photo to heal it"). */
export function Instruction({ icon: Glyph, children }: { icon?: Icon; children: ReactNode }) {
  return (
    <p className="m-0 flex items-start gap-2 rounded-[12px] bg-[var(--paper-2)] px-3 py-2.5 text-[12.5px] leading-[18px] text-[var(--ink)]" aria-live="polite">
      {Glyph ? <Glyph className="mt-px h-4 w-4 flex-none text-[var(--coral-ink)]" aria-hidden="true" /> : null}
      <span>{children}</span>
    </p>
  );
}

/** Keyboard keys in hints and the shortcut list. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex min-w-[22px] justify-center rounded-md border border-[var(--line-2)] bg-[var(--paper-3)] px-1.5 font-mono text-[11.5px] text-[var(--ink)]">{children}</kbd>;
}
