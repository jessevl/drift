/**
 * @file ValueField.tsx
 * @description A control's value readout that becomes a text field when clicked, so an exact number can be typed: Enter or leaving the field applies it (clamped to the range), Esc keeps the old value. In mono, bold once the value has moved from rest.
 * Used by: the Slider (RangeRow), ScrubDial, Stepper.
 */
import { useState } from 'react';
import { FOCUS } from '../focus';
import { parseTyped } from './valueMath';

interface ValueFieldProps {
  /** The control's name, for the field's label ("Exposure"). */
  label: string;
  /** The value as the design writes it ("+0.35", "−12", "4°"). */
  text: string;
  /** The number shown in the field when it opens. */
  value: number;
  moved: boolean;
  onValue: (value: number) => void;
}

export function ValueField({ label, text, value, moved, onValue }: ValueFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const tone = moved ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-2)]';
  if (draft === null) {
    return (
      <button
        type="button"
        aria-label={`${label}: ${text}. Type a value`}
        title="Click to type a value"
        onClick={() => setDraft(String(value))}
        className={`-mr-1 min-w-[44px] rounded-[var(--radius-glyph)] px-1.5 py-0.5 text-right font-mono text-xs tabular-nums hover:bg-[var(--active)] ${tone} ${FOCUS}`}
      >
        <span aria-hidden="true">{text}</span>
      </button>
    );
  }
  const apply = () => {
    const v = parseTyped(draft);
    setDraft(null);
    if (v !== null) onValue(v);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={`${label} value`}
      // Opening the field is the person's own request to type here.
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={apply}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') apply();
        else if (e.key === 'Escape') setDraft(null);
      }}
      className={`-mr-1 w-16 rounded-[var(--radius-glyph)] border border-[var(--coral-line)] bg-[var(--paper-2)] px-1.5 py-0.5 text-right font-mono text-xs tabular-nums text-[var(--ink)] outline-none`}
    />
  );
}
