/**
 * @file CropSection.tsx
 * @description The Crop tool: how to crop on the photo, the aspect presets as chips with a little drawing of each shape, the straighten dial (a ruler of degrees with a detent at level; the crop shrinks to the largest rectangle that stays on the picture), quarter turns and flips as labelled buttons, and a reset. The rectangle itself is dragged on the photo (CropOverlay).
 * Used by: the tool panel (desktop) and the phone sheet.
 */
import { Crop, FlipHorizontal2 as FlipHorizontal, FlipVertical2 as FlipVertical, Image, RotateCcw, RotateCw } from '@/items/icons/lucide';
import { applyAspect, aspectOf, fitCrop, largestCrop, RATIOS, turnedSize } from './engine/geometry';
import type { Recipe } from './engine/recipe';
import { ActionButton, Chips, Group, Instruction, type Change } from './controls';
import { DialRow } from './tactile/ScrubDial';
import { STRAIGHTEN } from './tools';

interface CropSectionProps {
  recipe: Recipe;
  /** The source's size (turned with the recipe for ratios). */
  source: [number, number];
  onChange: Change;
  onCommit: () => void;
  phone?: boolean;
}

/** A ratio's shape, drawn in a 16 px box; Free is a dashed square. */
function RatioGlyph({ value, free = false }: { value: number; free?: boolean }) {
  const w = value >= 1 ? 14 : 14 * value;
  const h = value >= 1 ? 14 / value : 14;
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" className="flex-none">
      <rect x={8 - w / 2} y={8 - h / 2} width={w} height={h} rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={free ? '2.5 2' : undefined} />
    </svg>
  );
}

export function CropSection({ recipe, source, onChange, onCommit, phone = false }: CropSectionProps) {
  const g = recipe.geometry;
  const [rw, rh] = turnedSize(g, source[0], source[1]);

  const setRatio = (ratio: string) => {
    const aspect = aspectOf(ratio, rw, rh);
    const crop = fitCrop({ ...g, crop: applyAspect(g.crop, aspect, rw, rh) }, rw, rh);
    onChange({ ...recipe, geometry: { ...g, ratio, crop } });
  };

  const straighten: Change = (next, transient) => {
    const angle = next.geometry.angle;
    // The crop follows the angle: the largest rectangle of its shape that has no empty corners.
    const aspect = aspectOf(g.ratio, rw, rh) ?? (g.crop.w * rw) / (g.crop.h * rh);
    const crop = largestCrop(angle, rw, rh, aspect);
    onChange({ ...recipe, geometry: { ...g, angle, crop } }, transient);
  };

  const turn = (by: 90 | -90) => {
    const rotate = (g.rotate + by + 360) % 360;
    onChange({ ...recipe, geometry: { ...g, rotate, angle: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, ratio: g.ratio === 'original' ? 'original' : 'free' } });
  };

  const flip = (axis: 'h' | 'v') => {
    const c = g.crop;
    const crop = axis === 'h' ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h };
    onChange({ ...recipe, geometry: { ...g, crop, flipH: axis === 'h' ? !g.flipH : g.flipH, flipV: axis === 'v' ? !g.flipV : g.flipV, angle: -g.angle } });
  };

  const options = RATIOS.map((r) => ({
    id: r.id,
    label: r.label,
    ...(r.id === 'original' ? { icon: Image } : { glyph: <RatioGlyph value={r.value ?? 1} free={r.id === 'free'} /> }),
  }));

  return (
    <div className="flex flex-col gap-2">
      <Instruction icon={Crop}>Drag the corners or edges on the photo to crop; drag inside the frame to move it.</Instruction>
      <Group title="Aspect ratio" resettable={false}>
        <div className="px-1">
          <Chips label="Aspect ratio" options={options} value={g.ratio} onChange={setRatio} wrap={!phone} />
        </div>
      </Group>
      <Group title="Straighten" onReset={g.angle !== 0 ? () => straighten({ ...recipe, geometry: { ...g, angle: 0 } }) : undefined}>
        <DialRow def={STRAIGHTEN} recipe={recipe} onChange={straighten} onCommit={onCommit} />
      </Group>
      <Group title="Turn and flip" resettable={false}>
        <div className="grid grid-cols-2 gap-1.5 px-1">
          <ActionButton icon={RotateCcw} label="Rotate left" onClick={() => turn(-90)} />
          <ActionButton icon={RotateCw} label="Rotate right" onClick={() => turn(90)} />
          <ActionButton icon={FlipHorizontal} label="Flip horizontal" pressed={g.flipH} onClick={() => flip('h')} title="Flip horizontally" />
          <ActionButton icon={FlipVertical} label="Flip vertical" pressed={g.flipV} onClick={() => flip('v')} title="Flip vertically" />
        </div>
      </Group>
    </div>
  );
}
