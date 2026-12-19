/**
 * @file MasksSection.tsx
 * @description The Masks tool: what masks do, a new mask of any kind as a labelled tile with its icon and what it selects, the list of masks (select, delete), and the selected mask's parts, how to shape it, inversion, the overlay switch (O) that shows where it applies, Amount and its eight adjustments.
 * Used by: the tool panel (desktop) and the phone sheet.
 */
import { Blend, Trash2 } from '@/items/icons/lucide';
import type { MaskKind } from './engine/local';
import type { Recipe } from './engine/recipe';
import { Group, Instruction, SliderRow, SwitchRow, type Change } from './controls';
import { FOCUS } from './focus';
import { addMask, canAddMask, KIND_INFO, KIND_LABELS, KINDS, maskSliders, maskSummary, removeMask, updateMask, type LocalTools } from './localTools';
import { MaskComponents } from './MaskComponents';

interface MasksSectionProps {
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  tools: LocalTools;
  phone?: boolean;
}

export function MasksSection({ recipe, onChange, onCommit, tools, phone = false }: MasksSectionProps) {
  const { selection, setSelection } = tools;
  const index = selection.mask !== null && selection.mask < recipe.masks.length ? selection.mask : null;
  const mask = index !== null ? recipe.masks[index] : undefined;
  const comp = mask ? mask.components[selection.component !== null && selection.component < mask.components.length ? selection.component : mask.components.length - 1] : undefined;

  const create = (kind: MaskKind) => {
    onChange(addMask(recipe, kind));
    setSelection({ ...selection, mask: recipe.masks.length, component: 0 });
  };
  const remove = (i: number) => {
    onChange(removeMask(recipe, i));
    setSelection({ ...selection, mask: null, component: null });
  };
  const sliders = index !== null ? maskSliders(index) : null;

  return (
    <div className="flex flex-col gap-2">
      <Instruction icon={comp ? KIND_INFO[comp.kind].icon : Blend}>{comp ? KIND_INFO[comp.kind].howTo : 'A mask changes only part of the photo. Choose what it should select:'}</Instruction>
      <Group title="New mask" resettable={false}>
        <div role="group" aria-label="New mask" className={`grid gap-1 px-1 ${phone ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {KINDS.map((kind) => {
            const { icon: Glyph, hint } = KIND_INFO[kind];
            return (
              <button
                key={kind}
                type="button"
                aria-label={KIND_LABELS[kind]}
                title={hint}
                disabled={!canAddMask(recipe, kind)}
                onClick={() => create(kind)}
                className={`flex items-center gap-2.5 rounded-[12px] border border-[var(--line-2)] px-2.5 py-2 text-left hover:bg-[var(--hover)] disabled:opacity-40 ${FOCUS}`}
              >
                <Glyph className="h-5 w-5 flex-none text-[var(--ink-2)]" aria-hidden="true" />
                <span className="flex min-w-0 flex-col">
                  <span className="text-[13px] text-[var(--ink)]">{KIND_LABELS[kind]}</span>
                  {phone ? null : <span className="text-[11.5px] leading-4 text-[var(--ink-2)]">{hint}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </Group>
      {recipe.masks.length > 0 ? (
        <Group title="Masks" resettable={false}>
          <ul aria-label="Masks" className="m-0 flex list-none flex-col gap-1 p-0 px-1">
            {recipe.masks.map((m, i) => (
              <li key={m.id} className={`flex items-center gap-2 rounded-[12px] px-2 py-1.5 ${i === index ? 'bg-[var(--coral-soft)] ring-1 ring-inset ring-[var(--coral-line)]' : 'hover:bg-[var(--hover)]'}`}>
                <button
                  type="button"
                  aria-pressed={i === index}
                  onClick={() => setSelection({ ...selection, mask: i === index ? null : i, component: null })}
                  className={`flex min-w-0 flex-1 flex-col rounded text-left ${FOCUS}`}
                >
                  <span className={`text-[13px] ${i === index ? 'font-semibold text-[var(--coral-ink)]' : 'text-[var(--ink)]'}`}>{m.name}</span>
                  <span className="truncate text-xs text-[var(--ink-2)]">{maskSummary(m)}</span>
                </button>
                <button type="button" aria-label={`Delete ${m.name}`} title="Delete mask" onClick={() => remove(i)} className={`flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] ${FOCUS}`}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </Group>
      ) : null}
      {mask && index !== null && sliders ? (
        <>
          <Group title={`${mask.name}: shape`} resettable={false}>
            <MaskComponents recipe={recipe} mask={index} onChange={onChange} onCommit={onCommit} tools={tools} phone={phone} />
            <SwitchRow id={`mask-${index}-invert`} label="Invert mask" hint="Apply everywhere except the selection" checked={mask.invert} onChange={(on) => onChange(updateMask(recipe, index, (m) => ({ ...m, invert: on })))} />
            <SwitchRow id="mask-overlay" label="Show overlay (O)" hint="Tints where the mask applies" checked={tools.overlay} onChange={tools.setOverlay} />
          </Group>
          <Group
            title={`${mask.name}: adjustments`}
            onReset={sliders.adjust.some((d) => d.get(recipe) !== 0) ? () => onChange(sliders.adjust.reduce((r, d) => d.set(r, 0), recipe)) : undefined}
          >
            <SliderRow def={sliders.amount} recipe={recipe} onChange={onChange} onCommit={onCommit} resetTo={100} stacked={phone} />
            {sliders.adjust.map((def) => (
              <SliderRow key={def.id} def={def} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} />
            ))}
          </Group>
        </>
      ) : null}
    </div>
  );
}
