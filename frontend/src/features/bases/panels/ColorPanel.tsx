/**
 * @file ColorPanel.tsx
 * @description The Colors section of a view's settings in the side panel: the conditional-color rules of the view. A condition rule has a condition (the same editor as the filter), a color from the tag palette and a target, a whole row (or card) or the cell of one field; the first matching rule wins. A color scale shades a number field's cells between two or three hues by value, and data bars draw a bar in proportion (colorScales.ts).
 * Used by: the view settings in the side panel (Customize › Colors).
 */
import { Plus, Trash2 } from '@/items/icons/lucide';
import { newBaseId, liveFields, type BaseDoc, type ConditionalColor, type FieldDef, type ViewDef } from '@/items/bases/types';
import { HUES, hueChipStyle, nextHue, toHue } from '@frameer/lib/hues';
import { FilterPanel } from './FilterPanel';
import { Select } from '@frameer/components/ui';

const SELECT = 'h-8 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)]';

interface Props {
  doc: BaseDoc;
  view: ViewDef;
  onChange: (colors: ConditionalColor[]) => void;
}

const NUMERIC = new Set(['number', 'rating', 'progress', 'autoNumber']);

/** A hue picker as a radio group of chips. */
function HueChoice({ label, value, onPick }: { label: string; value: string | undefined; onPick: (hue: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-1">
      {HUES.map((t) => (
        <button
          key={t.name}
          type="button"
          role="radio"
          aria-checked={toHue(value) === t.name}
          aria-label={t.label}
          title={t.label}
          onClick={() => onPick(t.name)}
          style={hueChipStyle(t.name)}
          className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-bold ${toHue(value) === t.name ? 'border-[var(--coral)] ring-2 ring-[var(--coral-line)]' : 'border-[var(--line-2)]'}`}
        >
          A
        </button>
      ))}
    </div>
  );
}

/** A color scale or data bar rule: the number field, and the hues. */
function ScaleRule({ rule, numbers, set }: { rule: ConditionalColor; numbers: FieldDef[]; set: (patch: Partial<ConditionalColor>) => void }) {
  const hues = rule.scale ?? ['red', 'green'];
  const three = hues.length >= 3;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Field" className={SELECT} value={rule.field ?? ''} onChange={(v) => set({ field: v })}>
          {numbers.map((f) => (
            <Select.Option key={f.id} value={f.id}>
              {f.name}
            </Select.Option>
          ))}
        </Select>
        {rule.kind === 'scale' ? (
          <Select aria-label="Scale points" className={SELECT} value={three ? '3' : '2'} onChange={(v) => set({ scale: v === '3' ? [hues[0] ?? 'red', 'yellow', hues[hues.length - 1] ?? 'green'] : [hues[0] ?? 'red', hues[hues.length - 1] ?? 'green'] })}>
            <Select.Option value="2">Two colors (lowest to highest)</Select.Option>
            <Select.Option value="3">Three colors (with the median)</Select.Option>
          </Select>
        ) : null}
      </div>
      {rule.kind === 'scale' ? (
        <>
          <HueChoice label="Lowest value" value={hues[0]} onPick={(h) => set({ scale: [h, ...hues.slice(1)] })} />
          {three ? <HueChoice label="Median" value={hues[1]} onPick={(h) => set({ scale: [hues[0] ?? 'red', h, hues[2] ?? 'green'] })} /> : null}
          <HueChoice label="Highest value" value={hues[hues.length - 1]} onPick={(h) => set({ scale: [...hues.slice(0, -1), h] })} />
        </>
      ) : (
        <HueChoice label="Bar color" value={rule.color} onPick={(h) => set({ color: h })} />
      )}
    </div>
  );
}

export function ColorPanel({ doc, view, onChange }: Props) {
  const rules = view.colors;
  const set = (id: string, patch: Partial<ConditionalColor>) => onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const numbers = liveFields(doc).filter((f) => NUMERIC.has(f.type));
  const addScale = (kind: 'scale' | 'bar') => onChange([...rules, { id: newBaseId('c'), kind, filter: { all: [] }, target: 'cell', field: numbers[0]?.id, color: 'blue', ...(kind === 'scale' ? { scale: ['red', 'green'] } : {}) }]);
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="color-panel">
      {rules.length === 0 ? <p className="text-[13px] text-[var(--ink-2)]">No color rules. Add one to color the rows that match a condition, or shade a number field by its values.</p> : null}
      {rules.map((rule, i) =>
        rule.kind === 'scale' || rule.kind === 'bar' ? (
          <section key={rule.id} aria-label={`${rule.kind === 'scale' ? 'Color scale' : 'Data bars'} ${i + 1}`} className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-2" data-testid="color-rule">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-[var(--ink)]">{rule.kind === 'scale' ? 'Color scale' : 'Data bars'}</span>
              <button type="button" aria-label={`Remove ${rule.kind === 'scale' ? 'color scale' : 'data bars'}`} onClick={() => onChange(rules.filter((r) => r.id !== rule.id))} className="ml-auto flex h-8 w-8 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)]">
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <ScaleRule rule={rule} numbers={numbers} set={(patch) => set(rule.id, patch)} />
          </section>
        ) : (
        <section key={rule.id} aria-label={`Color rule ${i + 1}`} className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-2" data-testid="color-rule">
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Color applies to" className={SELECT} value={rule.target} onChange={(v) => set(rule.id, { target: v === 'cell' ? 'cell' : 'row', field: v === 'cell' ? (rule.field ?? doc.primaryField) : undefined })}>
              <Select.Option value="row">The whole row or card</Select.Option>
              <Select.Option value="cell">One cell</Select.Option>
            </Select>
            {rule.target === 'cell' ? (
              <Select aria-label="Cell field" className={SELECT} value={rule.field ?? ''} onChange={(v) => set(rule.id, { field: v })}>
                {liveFields(doc).map((f) => (
                  <Select.Option key={f.id} value={f.id}>
                    {f.name}
                  </Select.Option>
                ))}
              </Select>
            ) : null}
            <div role="radiogroup" aria-label="Color" className="flex items-center gap-1">
              {HUES.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  role="radio"
                  aria-checked={toHue(rule.color) === t.name}
                  aria-label={t.label}
                  title={t.label}
                  onClick={() => set(rule.id, { color: t.name })}
                  style={hueChipStyle(t.name)}
                  className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-bold ${toHue(rule.color) === t.name ? 'border-[var(--coral)] ring-2 ring-[var(--coral-line)]' : 'border-[var(--line-2)]'}`}
                >
                  A
                </button>
              ))}
            </div>
            <button type="button" aria-label="Remove color rule" onClick={() => onChange(rules.filter((r) => r.id !== rule.id))} className="ml-auto flex h-8 w-8 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)]">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <FilterPanel inline doc={doc} filter={rule.filter} onChange={(filter) => set(rule.id, { filter })} />
        </section>
        ),
      )}
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => onChange([...rules, { id: newBaseId('c'), filter: { all: [] }, target: 'row', color: nextHue(rules.map((r) => r.color)) }])}
          className="flex h-8 w-fit items-center gap-1 rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" /> Add color rule
        </button>
        <button type="button" disabled={numbers.length === 0} title={numbers.length === 0 ? 'Add a number field first' : undefined} onClick={() => addScale('scale')} className="flex h-8 w-fit items-center gap-1 rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-40">
          <Plus className="h-4 w-4" aria-hidden="true" /> Add color scale
        </button>
        <button type="button" disabled={numbers.length === 0} title={numbers.length === 0 ? 'Add a number field first' : undefined} onClick={() => addScale('bar')} className="flex h-8 w-fit items-center gap-1 rounded-md px-2 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-40">
          <Plus className="h-4 w-4" aria-hidden="true" /> Add data bars
        </button>
      </div>
    </div>
  );
}
