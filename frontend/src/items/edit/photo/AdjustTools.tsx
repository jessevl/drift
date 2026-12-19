/**
 * @file AdjustTools.tsx
 * @description The adjustment tools. Light: Auto, exposure on a scrub dial (the control touched most, with fine steps and a detent at zero), then contrast, highlights, shadows, whites and blacks on tone tracks. Color: the profile as a segmented control, white balance (As shot, Auto, eyedropper, temperature and tint dials), vibrance and saturation on colour tracks, the colour mixer or, in black and white, the B&W mixer (both with the targeted adjustment), and the grading wheels. Effects: clarity, texture, dehaze, vignette, sharpening and film grain (amount, size, roughness and colour), halation and bloom as sliders. On phones each tool shows one control at a time over a dial (PhoneAdjust), and Color splits into Adjust, Mixer and Grading. Each group has its own Reset.
 * Used by: the tool panel (desktop) and the phone sheet.
 */
import { useState } from 'react';
import { Pipette, RotateCcw, WandSparkles } from '@/items/icons/lucide';
import type { Recipe } from './engine/recipe';
import { defaultRecipe } from './engine/recipe';
import { BwMixerSection, MixerSection, ProfileSection } from './ColorSections';
import { ActionButton, Group, SliderRow, type Change } from './controls';
import { GradingSection } from './GradingSection';
import { PhoneAdjust, RoundButton } from './PhoneAdjust';
import { DialRow } from './tactile/ScrubDial';
import { Segmented } from './tactile/Segmented';
import type { TargetState } from './tactile/targetMath';
import { BLOOM, bwMixed, changed, COLOR, editedBands, EFFECTS, GRAIN, graded, HALATION, LIGHT, resetAll, WHITE_BALANCE, type SliderDef } from './tools';
import { WhiteBalanceSection } from './WhiteBalanceSection';

interface Shared {
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  phone?: boolean;
}

function Sliders({ defs, recipe, onChange, onCommit, phone = false }: Shared & { defs: SliderDef[] }) {
  return (
    <>
      {defs.map((def) => (
        <SliderRow key={def.id} def={def} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} />
      ))}
    </>
  );
}

const resetOf = (defs: SliderDef[], p: Shared) => (changed(defs, p.recipe) ? () => p.onChange(resetAll(defs, p.recipe)) : undefined);

export function LightTool(p: Shared & { onAuto: () => void }) {
  const auto = <ActionButton icon={WandSparkles} label="Auto light" title="Sets all six sliders from the histogram" onClick={p.onAuto} />;
  if (p.phone) {
    return (
      <PhoneAdjust
        label="Light adjustments"
        defs={LIGHT}
        recipe={p.recipe}
        onChange={p.onChange}
        onCommit={p.onCommit}
        leading={<RoundButton icon={WandSparkles} label="Auto light" onClick={p.onAuto} />}
      />
    );
  }
  const [exposure, ...rest] = LIGHT;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5 px-1">{auto}</div>
      <Group title="Tone" onReset={resetOf(LIGHT, p)}>
        {exposure ? <DialRow def={exposure} recipe={p.recipe} onChange={p.onChange} onCommit={p.onCommit} /> : null}
        <Sliders defs={rest} {...p} />
      </Group>
    </div>
  );
}

interface ColorProps extends Shared {
  onAutoWhiteBalance: () => void;
  picking: boolean;
  onPick: () => void;
  target: TargetState;
  onTarget: (target: TargetState) => void;
}

type ColorPart = 'adjust' | 'mixer' | 'grading';

function MixerGroup(p: ColorProps) {
  const d = defaultRecipe();
  // The phone's Mixer tab names it already; the tool's Reset stays at the top.
  if (p.phone) return p.recipe.profile === 'mono' ? <BwMixerSection {...p} /> : <MixerSection {...p} />;
  return p.recipe.profile === 'mono' ? (
    <Group title="B&W mixer" onReset={bwMixed(p.recipe) ? () => p.onChange({ ...p.recipe, bw: d.bw }) : undefined}>
      <BwMixerSection {...p} />
    </Group>
  ) : (
    <Group title="Color mixer" onReset={editedBands(p.recipe).length > 0 ? () => p.onChange({ ...p.recipe, mixer: d.mixer }) : undefined}>
      <MixerSection {...p} />
    </Group>
  );
}

function GradingGroup(p: ColorProps) {
  if (p.phone) return <GradingSection {...p} />;
  return (
    <Group title="Color grading" onReset={graded(p.recipe) ? () => p.onChange({ ...p.recipe, grading: defaultRecipe().grading }) : undefined}>
      <GradingSection {...p} />
    </Group>
  );
}

function PhoneColor(p: ColorProps) {
  const [part, setPart] = useState<ColorPart>('adjust');
  const mono = p.recipe.profile === 'mono';
  return (
    <div className="flex flex-col gap-2">
      <div className="px-1">
        <Segmented
          label="Color controls"
          large
          options={[
            { id: 'adjust', label: 'Adjust' },
            { id: 'mixer', label: mono ? 'B&W mixer' : 'Mixer' },
            { id: 'grading', label: 'Grading' },
          ]}
          value={part}
          onChange={setPart}
        />
      </div>
      {part === 'adjust' ? (
        <>
          <ProfileSection {...p} />
          <WhiteBalanceSection {...p} onAuto={p.onAutoWhiteBalance} compact />
          <PhoneAdjust
            label="Color adjustments"
            defs={mono ? WHITE_BALANCE : [...WHITE_BALANCE, ...COLOR]}
            recipe={p.recipe}
            onChange={p.onChange}
            onCommit={p.onCommit}
            leading={
              <>
                <RoundButton icon={RotateCcw} label="White balance as shot" onClick={() => p.onChange({ ...p.recipe, color: { ...p.recipe.color, temp: 0, tint: 0 } })} />
                <RoundButton icon={WandSparkles} label="Auto white balance" onClick={p.onAutoWhiteBalance} />
                <RoundButton icon={Pipette} label="Pick a neutral spot" pressed={p.picking} onClick={p.onPick} />
              </>
            }
          />
        </>
      ) : part === 'mixer' ? (
        <MixerGroup {...p} />
      ) : (
        <GradingGroup {...p} />
      )}
    </div>
  );
}

export function ColorTool(p: ColorProps) {
  const { recipe, onChange } = p;
  if (p.phone) return <PhoneColor {...p} />;
  return (
    <div className="flex flex-col gap-2">
      <Group title="Profile" onReset={recipe.profile !== 'color' ? () => onChange({ ...recipe, profile: 'color' }) : undefined}>
        <ProfileSection {...p} />
      </Group>
      <Group title="White balance" onReset={resetOf(WHITE_BALANCE, p)}>
        <WhiteBalanceSection {...p} onAuto={p.onAutoWhiteBalance} />
      </Group>
      {recipe.profile !== 'mono' ? (
        <Group title="Presence" onReset={resetOf(COLOR, p)}>
          <Sliders defs={COLOR} {...p} />
        </Group>
      ) : null}
      <MixerGroup {...p} />
      <GradingGroup {...p} />
    </div>
  );
}

export function EffectsTool(p: Shared) {
  if (p.phone) return <PhoneAdjust label="Effects" defs={[...EFFECTS, ...GRAIN, ...HALATION, ...BLOOM]} recipe={p.recipe} onChange={p.onChange} onCommit={p.onCommit} />;
  return (
    <div className="flex flex-col gap-2">
      <Group title="Effects" onReset={resetOf(EFFECTS, p)}>
        <Sliders defs={EFFECTS} {...p} />
      </Group>
      <Group title="Grain" onReset={resetOf(GRAIN, p)}>
        <Sliders defs={GRAIN} {...p} />
      </Group>
      <Group title="Halation" onReset={resetOf(HALATION, p)}>
        <Sliders defs={HALATION} {...p} />
      </Group>
      <Group title="Bloom" onReset={resetOf(BLOOM, p)}>
        <Sliders defs={BLOOM} {...p} />
      </Group>
    </div>
  );
}
