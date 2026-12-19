/**
 * @file PhoneAdjust.tsx
 * @description The phone's way to adjust (Apple Photos' pattern): one control at a time. The chosen control's name and value (tap the value to type one) sit over a row of round buttons, one per control, each ringed with how far its value has moved (clockwise for more, the other way for less); under them the scrub dial for the chosen one, full width, with 44 px and larger targets. The row scrolls sideways and keeps the chosen button in view; the arrow keys move along it.
 * Used by: the phone sheet's Light, Color and Effects tools.
 */
import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
import type { Change } from './controls';
import type { Recipe } from './engine/recipe';
import { FOCUS } from './focus';
import { ScrubDial } from './tactile/ScrubDial';
import { trackFor } from './tactile/tracks';
import { ValueField } from './tactile/ValueField';
import { formatValue, ringShare, settle } from './tactile/valueMath';
import type { SliderDef } from './tools';

interface PhoneAdjustProps {
  /** The controls, in order (a tool's list, so new rows join on their own). */
  defs: SliderDef[];
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  label: string;
  /** A round button before the controls (Auto). */
  leading?: ReactNode;
  /** Named before the chosen control ("Orange" · Hue). */
  title?: string;
}

/** A round button in the row before the controls (Auto, the eyedropper): dashed, so it reads as an action, not a value. */
export function RoundButton({ icon: Glyph, label, onClick, pressed }: { icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>; label: string; onClick: () => void; pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`flex h-12 w-12 flex-none items-center justify-center rounded-full border border-dashed active:bg-[var(--active)] ${FOCUS} ${pressed ? 'border-[var(--coral-line)] bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'border-[var(--line-2)] text-[var(--ink-2)]'}`}
    >
      <Glyph className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

const R = 21;
const C = 2 * Math.PI * R;

function Ring({ share }: { share: number }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90" style={share < 0 ? { scale: '1 -1' } : undefined}>
      <circle cx="24" cy="24" r={R} fill="none" stroke="var(--line-2)" strokeWidth="2" />
      {share !== 0 ? <circle cx="24" cy="24" r={R} fill="none" stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${Math.abs(share) * C} ${C}`} /> : null}
    </svg>
  );
}

export function PhoneAdjust({ defs, recipe, onChange, onCommit, label, leading, title }: PhoneAdjustProps) {
  const [chosen, setChosen] = useState(defs[0]?.id ?? '');
  const row = useRef<HTMLDivElement>(null);
  const def = defs.find((d) => d.id === chosen) ?? defs[0];
  useEffect(() => {
    row.current?.querySelector<HTMLElement>(`[data-adjust="${chosen}"]`)?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  }, [chosen]);
  if (!def) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    const at = defs.findIndex((d) => d.id === def.id);
    const next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : null;
    const d = next === null ? undefined : defs[Math.min(defs.length - 1, Math.max(0, next))];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    setChosen(d.id);
    row.current?.querySelector<HTMLElement>(`[data-adjust="${d.id}"]`)?.focus();
  };

  const value = def.get(recipe);
  const rest = def.rest ?? 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-center gap-2 text-[13px]">
        <span className="font-semibold text-[var(--ink)]">
          {title ? <span className="text-[var(--ink-2)]">{title} · </span> : null}
          {def.label}
        </span>
        <ValueField label={def.label} text={formatValue(def, value)} value={value} moved={Math.abs(value - rest) > 1e-9} onValue={(v) => onChange(def.set(recipe, settle(v, def)))} />
      </div>
      <div ref={row} role="group" aria-label={label} onKeyDown={onKeyDown} className="flex gap-2 overflow-x-auto px-3 py-1 [scrollbar-width:none]">
        {leading}
        {defs.map((d) => {
          const on = d.id === def.id;
          const Glyph = d.icon;
          const v = d.get(recipe);
          return (
            <button
              key={d.id}
              type="button"
              data-adjust={d.id}
              aria-pressed={on}
              aria-label={`${d.label}, ${formatValue(d, v)}`}
              tabIndex={on ? 0 : -1}
              onClick={() => setChosen(d.id)}
              className={`relative flex h-12 w-12 flex-none items-center justify-center rounded-full transition-colors duration-[var(--dur-instant)] ${FOCUS} ${on ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'}`}
            >
              <Ring share={ringShare(d, v)} />
              {Glyph ? <Glyph className="h-5 w-5" aria-hidden="true" /> : <span className="text-[11px]">{d.label.slice(0, 2)}</span>}
            </button>
          );
        })}
      </div>
      <ScrubDial key={def.id} def={def} value={value} rest={rest} track={trackFor(def.id)} onValue={(v, transient) => onChange(def.set(recipe, v), transient)} onCommit={onCommit} phone />
    </div>
  );
}
