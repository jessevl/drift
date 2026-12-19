/**
 * @file ColorSections.tsx
 * @description The profile (Color, Vivid, B&W) as a segmented control; the colour mixer as eight coloured band chips (Red to Magenta; a dot marks a band that holds changes) with the chosen band's hue, saturation and luminance on tracks that show where each goes; the B&W mixer that takes its place in black and white (one lightness slider per band); and the targeted adjustment both share: switched on, a drag up or down on the photo changes the colour under the pointer (TargetOverlay), and the chips follow it to that band.
 * Used by: the Color tool.
 */
import type { ReactNode } from 'react';
import { Contrast, Crosshair, Palette, Sparkle } from '@/items/icons/lucide';
import { BANDS, type Profile, type Recipe } from './engine/recipe';
import { ActionButton, Instruction, SliderRow, type Change } from './controls';
import { FOCUS } from './focus';
import { PhoneAdjust, RoundButton } from './PhoneAdjust';
import { Segmented, type Segment } from './tactile/Segmented';
import type { TargetProp, TargetState } from './tactile/targetMath';
import { bandHue, swatch } from './tactile/tracks';
import { BAND_LABELS, BW_MIXER, editedBands, mixerSliders } from './tools';

interface Props {
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  phone?: boolean;
}

interface TargetProps {
  target: TargetState;
  onTarget: (target: TargetState) => void;
}

const PROPS: Segment<TargetProp>[] = [
  { id: 'h', label: 'Hue' },
  { id: 's', label: 'Saturation' },
  { id: 'l', label: 'Luminance' },
];

/** The targeted adjustment's switch, what it changes, and how to use it. */
function TargetToggle({ target, onTarget, mono, phone, children }: TargetProps & { mono: boolean; phone: boolean; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 px-1">
      {children !== undefined ? (
        <div className="flex items-center gap-1.5">
          {children}
          <ActionButton icon={Crosshair} label="Drag on photo" pressed={target.on} onClick={() => onTarget({ ...target, on: !target.on })} title="Change a colour by dragging up or down on it in the photo" />
        </div>
      ) : null}
      {target.on ? (
        <>
          <Instruction icon={Crosshair}>
            Press on a colour in the photo and drag up or down to {mono ? 'make it lighter or darker in black and white' : 'change it'}. Esc stops.
          </Instruction>
          {!mono ? <Segmented label="A drag changes" options={PROPS} value={target.prop} onChange={(prop) => onTarget({ ...target, prop })} large={phone} /> : null}
        </>
      ) : null}
    </div>
  );
}

export function MixerSection({ recipe, onChange, onCommit, phone = false, target, onTarget }: Props & TargetProps) {
  const band = target.band;
  const edited = editedBands(recipe);
  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label="Colour band" className={phone ? 'grid grid-cols-8 px-0.5 py-1' : 'flex items-center justify-between gap-1 px-1.5 py-1'}>
        {BANDS.map((b) => {
          const on = b === band;
          return (
            <button
              key={b}
              type="button"
              aria-pressed={on}
              aria-label={`${BAND_LABELS[b]}${edited.includes(b) ? ', edited' : ''}`}
              title={BAND_LABELS[b]}
              onClick={() => onTarget({ ...target, band: b })}
              className={`relative flex flex-none items-center justify-center rounded-full ${phone ? 'h-11 w-full' : 'h-8 w-8'} ${FOCUS}`}
            >
              <span
                aria-hidden="true"
                className={`block rounded-full transition-transform duration-[var(--dur-instant)] ${phone ? 'h-8 w-8' : 'h-6 w-6'} ${on ? 'scale-110 ring-2 ring-[var(--coral)] ring-offset-2 ring-offset-[var(--paper)]' : 'hover:scale-110'}`}
                style={{ background: swatch(0.7, 0.14, bandHue(b)) }}
              />
              {edited.includes(b) ? <span aria-hidden="true" className="absolute right-0 top-0 h-2 w-2 rounded-full border border-[var(--paper)] bg-[var(--ink)]" /> : null}
            </button>
          );
        })}
      </div>
      {phone ? (
        <>
          {/* The phone names the band over its dial and keeps the targeted adjustment's switch in the row of controls. */}
          <TargetToggle target={target} onTarget={onTarget} mono={false} phone />
          <PhoneAdjust
            key={band}
            label={`${BAND_LABELS[band]} adjustments`}
            title={BAND_LABELS[band]}
            defs={mixerSliders(band)}
            recipe={recipe}
            onChange={onChange}
            onCommit={onCommit}
            leading={<RoundButton icon={Crosshair} label="Drag on photo" pressed={target.on} onClick={() => onTarget({ ...target, on: !target.on })} />}
          />
        </>
      ) : (
        <>
          <TargetToggle target={target} onTarget={onTarget} mono={false} phone={false}>
            <p className="m-0 flex-1 pl-1 text-[13px] font-semibold text-[var(--ink)]" aria-live="polite">
              {BAND_LABELS[band]}
            </p>
          </TargetToggle>
          {mixerSliders(band).map((def) => (
            <SliderRow key={def.id} def={def} recipe={recipe} onChange={onChange} onCommit={onCommit} />
          ))}
        </>
      )}
    </div>
  );
}

const PROFILES: Segment<Profile>[] = [
  { id: 'color', label: 'Color', icon: Palette },
  { id: 'vivid', label: 'Vivid', icon: Sparkle },
  { id: 'mono', label: 'B&W', icon: Contrast },
];

/** The base rendering: as shot, Vivid (more contrast and colour), or black and white. */
export function ProfileSection({ recipe, onChange, phone = false }: Props) {
  return (
    <div className="px-1 py-1">
      <Segmented label="Profile" options={PROFILES} value={recipe.profile} onChange={(profile) => onChange({ ...recipe, profile })} large={phone} />
    </div>
  );
}

/** The B&W mixer: how light each colour turns in black and white. */
export function BwMixerSection({ recipe, onChange, onCommit, phone = false, target, onTarget }: Props & TargetProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <TargetToggle target={target} onTarget={onTarget} mono phone={phone}>
        <span className="flex-1" />
      </TargetToggle>
      {BW_MIXER.map((def) => (
        <SliderRow key={def.id} def={def} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} />
      ))}
    </div>
  );
}
