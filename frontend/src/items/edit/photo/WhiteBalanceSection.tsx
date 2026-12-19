/**
 * @file WhiteBalanceSection.tsx
 * @description White balance in the Color tool: As shot (back to the camera's own balance), Auto and the eyedropper (click something on the photo that should be grey or white), then temperature and tint as scrub dials over gradients that show where they go (blue to yellow, green to magenta). There are no light presets (Daylight, Tungsten ...): the photos the editor opens are already white balanced by the camera, so the sliders are a shift from that balance, not a colour temperature, and a named light would mean nothing reliable (Lightroom offers only As shot, Auto and Custom for such files for the same reason).
 * Used by: the Color tool (desktop panel and phone sheet).
 */
import { Pipette, RotateCcw, WandSparkles } from '@/items/icons/lucide';
import { ActionButton, Instruction, type Change } from './controls';
import type { Recipe } from './engine/recipe';
import { DialRow } from './tactile/ScrubDial';
import { TEMP_TRACK, TINT_TRACK } from './tactile/tracks';
import { WHITE_BALANCE } from './tools';

interface WhiteBalanceProps {
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  onAuto: () => void;
  picking: boolean;
  onPick: () => void;
  /** Phone: only the eyedropper's instruction; As shot, Auto, the eyedropper, temperature and tint sit in the one-at-a-time bar. */
  compact?: boolean;
}

export function WhiteBalanceSection({ recipe, onChange, onCommit, onAuto, picking, onPick, compact = false }: WhiteBalanceProps) {
  const [temp, tint] = WHITE_BALANCE;
  const shot = recipe.color.temp === 0 && recipe.color.tint === 0;
  return (
    <div className="flex flex-col gap-1.5">
      {!compact ? (
        <div className="flex flex-wrap gap-1.5 px-1">
          <ActionButton icon={RotateCcw} label="As shot" disabled={shot} title="The camera's own white balance" onClick={() => onChange({ ...recipe, color: { ...recipe.color, temp: 0, tint: 0 } })} />
          <ActionButton icon={WandSparkles} label="Auto" title="Neutral white balance from the photo" onClick={onAuto} />
          <ActionButton icon={Pipette} label={picking ? 'Click a neutral spot' : 'Pick neutral'} pressed={picking} onClick={onPick} title="Click something that should be grey or white" />
        </div>
      ) : null}
      {picking ? <Instruction icon={Pipette}>Click something on the photo that should be grey or white. Esc stops.</Instruction> : null}
      {!compact && temp ? <DialRow def={temp} recipe={recipe} onChange={onChange} onCommit={onCommit} track={TEMP_TRACK} /> : null}
      {!compact && tint ? <DialRow def={tint} recipe={recipe} onChange={onChange} onCommit={onCommit} track={TINT_TRACK} /> : null}
    </div>
  );
}
