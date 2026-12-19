/**
 * @file HealSection.tsx
 * @description The Heal tool: how to use it ("Click a spot on the photo to heal it"), heal or clone for the next spot, its size, feather and opacity (a selected spot changes with them), how many spots there are, and Delete spot and Clear all. Spots are placed by clicking the photo; their pins are dragged there (LocalOverlay).
 * Used by: the tool panel (desktop) and the phone sheet.
 */
import { Bandage, Stamp, Trash2 } from '@/items/icons/lucide';
import type { Recipe } from './engine/recipe';
import { ActionButton, Chips, Group, Instruction, RangeRow, type Change } from './controls';
import { removeSpot, SETTING, updateSpot, type HealSettings, type LocalTools } from './localTools';

interface HealSectionProps {
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  tools: LocalTools;
  phone?: boolean;
}

type Setting = 'size' | 'feather' | 'opacity';

export function HealSection({ recipe, onChange, onCommit, tools, phone = false }: HealSectionProps) {
  const { heal, setHeal, selection, setSelection } = tools;
  const index = selection.spot;
  const spot = index !== null ? recipe.heal[index] : undefined;
  const shown: HealSettings = spot ? { mode: spot.mode, size: Math.round(spot.r * 1000) / 10, feather: spot.feather, opacity: spot.opacity } : heal;

  const set = (patch: Partial<HealSettings>, transient = false) => {
    setHeal({ ...heal, ...patch });
    if (index === null || !spot) return;
    onChange(
      updateSpot(recipe, index, (s) => ({
        ...s,
        mode: patch.mode ?? s.mode,
        r: patch.size !== undefined ? patch.size / 100 : s.r,
        feather: patch.feather ?? s.feather,
        opacity: patch.opacity ?? s.opacity,
      })),
      transient,
    );
  };
  const slider = (key: Setting) => {
    const def = key === 'size' ? SETTING.spotSize : key === 'feather' ? SETTING.feather : SETTING.opacity;
    return <RangeRow key={key} def={def} value={shown[key]} onValue={(v, transient) => set({ [key]: v }, transient)} onCommit={onCommit} stacked={phone} resetTo={key === 'size' ? 2 : key === 'opacity' ? 100 : 50} />;
  };

  const count = recipe.heal.length;
  return (
    <div className="flex flex-col gap-2">
      <Instruction icon={Bandage}>
        {count === 0 ? 'Click a spot on the photo to heal it. Drift finds clean pixels nearby to cover it.' : `${count} ${count === 1 ? 'spot' : 'spots'}. Click another spot to heal it; drag a pin to move a spot or where it takes its pixels from.`}
      </Instruction>
      <Group title={spot ? 'Selected spot' : 'Next spot'} resettable={false}>
        <div className="px-1 pb-1">
          <Chips
            label="Spot kind"
            options={[
              { id: 'heal', label: 'Heal', icon: Bandage },
              { id: 'clone', label: 'Clone', icon: Stamp },
            ]}
            value={shown.mode}
            onChange={(mode) => set({ mode })}
          />
          <p className="m-0 px-1 pt-1.5 text-[11.5px] leading-4 text-[var(--ink-2)]">{shown.mode === 'heal' ? 'Heal blends the new pixels into what surrounds the spot.' : 'Clone copies the pixels exactly, edges and all.'}</p>
        </div>
        {(['size', 'feather', 'opacity'] as const).map(slider)}
      </Group>
      <div className="flex flex-wrap gap-1.5 px-1">
        <ActionButton
          icon={Trash2}
          label="Delete spot"
          title="Delete the selected spot (Delete)"
          disabled={index === null}
          onClick={() => {
            if (index === null) return;
            onChange(removeSpot(recipe, index));
            setSelection({ ...selection, spot: null });
          }}
        />
        <ActionButton
          label="Clear all"
          disabled={count === 0}
          onClick={() => {
            onChange({ ...recipe, heal: [] });
            setSelection({ ...selection, spot: null });
          }}
        />
      </div>
    </div>
  );
}
