/**
 * @file GradingSection.tsx
 * @description Colour grading as wheels (Lightroom's and DaVinci's way): four small wheels choose the range (shadows, midtones, highlights, global; each shows where its puck sits, and a dot marks one that holds colour), the chosen range opens as a large wheel whose puck sets hue and strength together, with both numbers to type under it, a luminance slider for that range, then blending and balance.
 * Used by: the Color tool (desktop panel and phone sheet).
 */
import { useState } from 'react';
import type { Recipe } from './engine/recipe';
import { SliderRow, type Change } from './controls';
import { FOCUS } from './focus';
import { ColorWheel, MiniWheel } from './tactile/ColorWheel';
import { lightnessTrack } from './tactile/tracks';
import { ValueField } from './tactile/ValueField';
import { GRADING_BALANCE, GRADING_BLENDING, gradingSliders, WHEELS, type Wheel } from './tools';

interface Props {
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  phone?: boolean;
}

const WHEEL_LABELS: Record<Wheel, string> = { shadows: 'Shadows', midtones: 'Midtones', highlights: 'Highlights', global: 'Global' };

export function GradingSection({ recipe, onChange, onCommit, phone = false }: Props) {
  const [wheel, setWheel] = useState<Wheel>('shadows');
  const g = recipe.grading[wheel];
  const lumDef = gradingSliders(wheel)[2];
  const setWheelValue = (next: Partial<typeof g>, transient = false) => onChange({ ...recipe, grading: { ...recipe.grading, [wheel]: { ...g, ...next } } }, transient);
  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label="Tonal range" className="grid grid-cols-4 gap-1 px-1">
        {WHEELS.map((id) => {
          const w = recipe.grading[id];
          const on = id === wheel;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              aria-label={`${WHEEL_LABELS[id]}${w.c > 0 || w.l !== 0 ? ', graded' : ''}`}
              onClick={() => setWheel(id)}
              className={`relative flex flex-col items-center gap-1 rounded-[var(--radius-tab)] py-1.5 text-[11.5px] ${phone ? 'min-h-[60px]' : ''} ${FOCUS} ${
                on ? 'bg-[var(--coral-soft)] font-semibold text-[var(--coral-ink)] ring-1 ring-inset ring-[var(--coral-line)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'
              }`}
            >
              <MiniWheel value={w} size={phone ? 30 : 34} />
              {WHEEL_LABELS[id]}
              {w.c > 0 || w.l !== 0 ? <span aria-hidden="true" className="absolute right-2 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--ink)]" /> : null}
            </button>
          );
        })}
      </div>
      <div className="flex flex-col items-center gap-1.5 py-1.5">
        <ColorWheel key={wheel} label={WHEEL_LABELS[wheel]} value={{ h: g.h, c: g.c }} onValue={(v, transient) => setWheelValue(v, transient)} onCommit={onCommit} size={phone ? 140 : 184} />
        <div className="flex items-center gap-3 text-[12px] text-[var(--ink-2)]">
          <span className="flex items-center gap-1">
            Hue
            <ValueField label={`${WHEEL_LABELS[wheel]} hue`} text={`${Math.round(g.h)}°`} value={Math.round(g.h)} moved={g.c > 0} onValue={(h) => setWheelValue({ h: ((Math.round(h) % 360) + 360) % 360 })} />
          </span>
          <span className="flex items-center gap-1">
            Strength
            <ValueField label={`${WHEEL_LABELS[wheel]} strength`} text={String(Math.round(g.c))} value={Math.round(g.c)} moved={g.c > 0} onValue={(c) => setWheelValue({ c: Math.round(Math.min(100, Math.max(0, c))) })} />
          </span>
        </div>
      </div>
      {lumDef ? <SliderRow def={lumDef} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} track={g.c > 0 ? lightnessTrack(g.h) : undefined} /> : null}
      <SliderRow def={GRADING_BLENDING} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} />
      <SliderRow def={GRADING_BALANCE} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} />
    </div>
  );
}
