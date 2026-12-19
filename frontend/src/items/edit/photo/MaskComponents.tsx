/**
 * @file MaskComponents.tsx
 * @description The parts of the selected mask: one row per component (its kind, how it combines with the ones above, invert, delete), buttons that add a component, and the selected component's own settings: paint or erase with size, feather and flow for a brush, the range of a luminance range, the picked colour and range of a colour range, the feather of a radial gradient. Gradients are shaped by their pins on the photo.
 * Used by: MasksSection (desktop and phone).
 */
import { Select } from '@frameer/components/ui';
import { Eraser, Paintbrush, Pipette, Plus, Trash2 } from '@/items/icons/lucide';
import type { MaskKind, MaskOp } from './engine/local';
import type { Recipe } from './engine/recipe';
import { ActionButton, Chips, RangeRow, SliderRow, type Change } from './controls';
import { FOCUS } from './focus';
import { addComponent, canAddComponent, componentSliders, KIND_INFO, KIND_LABELS, KINDS, OP_LABELS, removeComponent, SETTING, updateComponent, type LocalTools } from './localTools';

interface MaskComponentsProps {
  recipe: Recipe;
  mask: number;
  onChange: Change;
  onCommit: () => void;
  tools: LocalTools;
  phone?: boolean;
}

const SMALL = `flex h-8 items-center gap-1 rounded-full border border-[var(--line-2)] px-2.5 text-[12.5px] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-40 ${FOCUS}`;
const ICON = 'flex h-8 w-8 flex-none items-center justify-center rounded-lg text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

function KindIcon({ kind }: { kind: MaskKind }) {
  const Glyph = KIND_INFO[kind].icon;
  return <Glyph className="h-4 w-4 flex-none text-[var(--ink-2)]" aria-hidden="true" />;
}

export function MaskComponents({ recipe, mask, onChange, onCommit, tools, phone = false }: MaskComponentsProps) {
  const m = recipe.masks[mask];
  if (!m) return null;
  const { selection, setSelection, brush, setBrush } = tools;
  const selected = selection.mask === mask && selection.component !== null && selection.component < m.components.length ? selection.component : m.components.length - 1;
  const comp = m.components[selected];
  const select = (component: number) => setSelection({ ...selection, mask, component });

  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={`Parts of ${m.name}`} className="m-0 flex list-none flex-col gap-1 p-0 px-1">
        {m.components.map((c, i) => (
          <li key={i} className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 ${i === selected ? 'bg-[var(--paper-3)]' : ''}`}>
            <button type="button" aria-pressed={i === selected} onClick={() => select(i)} className={`flex min-w-0 flex-1 items-center gap-1.5 truncate rounded text-left text-[13px] ${FOCUS}`}>
              <KindIcon kind={c.kind} />
              {KIND_LABELS[c.kind]}
            </button>
            {i > 0 ? (
              <Select
                aria-label={`How ${KIND_LABELS[c.kind]} combines`}
                value={c.op}
                size="sm"
                variant="minimal"
                options={(Object.keys(OP_LABELS) as MaskOp[]).map((op) => ({ value: op, label: OP_LABELS[op] }))}
                onChange={(v) => onChange(updateComponent(recipe, mask, i, (x) => ({ ...x, op: v === 'subtract' || v === 'intersect' ? v : 'add' })))}
                className="h-7 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-xs text-[var(--ink)]"
              />
            ) : null}
            <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
              <input type="checkbox" checked={c.invert} onChange={(e) => onChange(updateComponent(recipe, mask, i, (x) => ({ ...x, invert: e.target.checked })))} className="h-3.5 w-3.5 accent-[var(--coral)]" />
              Invert
            </label>
            <button type="button" aria-label={`Remove ${KIND_LABELS[c.kind]}`} className={ICON} onClick={() => onChange(removeComponent(recipe, mask, i))}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div role="group" aria-label="Add to this mask" className="flex flex-wrap gap-1.5 px-1">
        {KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            className={SMALL}
            disabled={!canAddComponent(recipe, mask, kind)}
            onClick={() => {
              onChange(addComponent(recipe, mask, kind));
              select(m.components.length);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {KIND_LABELS[kind]}
          </button>
        ))}
      </div>
      {comp?.kind === 'brush' ? (
        <>
          <Chips
            label="Brush"
            options={[
              { id: 'paint', label: 'Paint', icon: Paintbrush },
              { id: 'erase', label: 'Erase', icon: Eraser },
            ]}
            value={brush.erase ? 'erase' : 'paint'}
            onChange={(id) => setBrush({ ...brush, erase: id === 'erase' })}
          />
          <RangeRow def={SETTING.brushSize} value={brush.size} onValue={(size) => setBrush({ ...brush, size })} stacked={phone} resetTo={4} />
          <RangeRow def={SETTING.feather} value={brush.feather} onValue={(feather) => setBrush({ ...brush, feather })} stacked={phone} resetTo={60} />
          <RangeRow def={SETTING.flow} value={brush.flow} onValue={(flow) => setBrush({ ...brush, flow })} stacked={phone} resetTo={100} />
        </>
      ) : null}
      {comp?.kind === 'color' ? (
        <div className="px-1">
          <ActionButton icon={Pipette} pressed={tools.pickingColor} onClick={() => tools.setPickingColor(!tools.pickingColor)} label={tools.pickingColor ? 'Click a color on the photo…' : 'Pick a color'} />
        </div>
      ) : null}
      {comp ? componentSliders(mask, selected, comp).map((def) => <SliderRow key={def.id} def={def} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} />) : null}
    </div>
  );
}
