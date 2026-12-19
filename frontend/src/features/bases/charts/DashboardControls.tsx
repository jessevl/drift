/**
 * @file DashboardControls.tsx
 * @description The quick controls at the top of a dashboard: the range as a segmented control (Month, 3 months, Year, All), the pick menu over one choice field ("Account: All"), and, while the layout is being edited, the selects that choose which date and choice field they work on.
 * Used by: the dashboard view.
 */
import { useState } from 'react';
import { ChevronDown } from '@/items/icons/lucide';
import { Select } from '@frameer/components/ui';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { MenuList } from '@/items/ui/MenuList';
import { optionsOf } from '@/items/bases/format';
import { liveFields, type BaseDoc, type FieldDef } from '@/items/bases/types';
import { RANGES, type RangeId } from './dashboardRange';

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

/** Month, 3 months, Year, All: one is on. */
export function RangeControl({ value, onChange }: { value: RangeId; onChange: (range: RangeId) => void }) {
  return (
    <div role="radiogroup" aria-label="Range" data-testid="dashboard-range" className="flex h-[34px] rounded-xl bg-[var(--paper-3)] p-[3px]">
      {RANGES.map((range) => (
        <button
          key={range.id}
          type="button"
          role="radio"
          aria-checked={value === range.id}
          onClick={() => onChange(range.id)}
          className={`flex items-center rounded-[9px] px-3 text-[13px] ${FOCUS} ${value === range.id ? 'bg-[var(--paper)] font-semibold text-[var(--ink)] shadow-[var(--shadow-pill)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
        >
          {range.label}
        </button>
      ))}
    </div>
  );
}

/** "Account: All" and a menu of the field's options; choosing one narrows every block that uses the filter bar. */
export function PickMenu({ field, value, onChange }: { field: FieldDef; value: string | null; onChange: (optionId: string | null) => void }) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const options = optionsOf(field);
  const current = options.find((o) => o.id === value);
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        data-testid="dashboard-pick"
        onClick={(event) => setAnchor(anchor ? null : anchorOf(event.currentTarget))}
        className={`flex h-[34px] items-center gap-1.5 rounded-xl border border-[var(--line-2)] px-3 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--hover)] ${FOCUS}`}
      >
        {field.name}: {current?.name ?? 'All'}
        <ChevronDown className="h-3.5 w-3.5 text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
      </button>
      {anchor ? (
        <FloatingPanel anchor={anchor} onClose={() => setAnchor(null)} label={`Show by ${field.name}`} role="menu">
          <MenuList
            onDone={() => setAnchor(null)}
            entries={[{ id: 'all', label: `All ${field.name.toLowerCase()} values`, checked: value === null, onSelect: () => onChange(null) }, ...options.map((o) => ({ id: o.id, label: o.name, checked: value === o.id, onSelect: () => onChange(o.id) }))]}
          />
        </FloatingPanel>
      ) : null}
    </>
  );
}

const SELECT = 'h-7 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1 text-xs text-[var(--ink)]';

/** While editing the layout: which date field the range works on, and which choice field the pick menu offers ("None" turns a control off). */
export function ControlFields({ doc, range, pick, onRange, onPick }: { doc: BaseDoc; range: string; pick: string; onRange: (fieldId: string) => void; onPick: (fieldId: string) => void }) {
  const fields = liveFields(doc);
  const dates = fields.filter((f) => f.type === 'date');
  const picks = fields.filter((f) => f.type === 'select' || f.type === 'status');
  return (
    <>
      {dates.length > 0 ? (
        <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
          Range field
          <Select aria-label="Range field" value={range} onChange={onRange} className={SELECT}>
            <Select.Option value="">None</Select.Option>
            {dates.map((f) => (
              <Select.Option key={f.id} value={f.id}>
                {f.name}
              </Select.Option>
            ))}
          </Select>
        </label>
      ) : null}
      {picks.length > 0 ? (
        <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
          Menu field
          <Select aria-label="Menu field" value={pick} onChange={onPick} className={SELECT}>
            <Select.Option value="">None</Select.Option>
            {picks.map((f) => (
              <Select.Option key={f.id} value={f.id}>
                {f.name}
              </Select.Option>
            ))}
          </Select>
        </label>
      ) : null}
    </>
  );
}
