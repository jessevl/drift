/**
 * @file PivotSettings.tsx
 * @description The settings of a pivot, as sections of the side panel's one scroll: the row and column fields (date bucket, how many keys before "Other", their order), up to four values (a calculation and its field), and the display (show as value or a share of the row, column or whole; subtotals; totals; heat shading). Every control edits the `PivotSpec`, as the chart settings edit a chart's.
 * Used by: the settings panel (a pivot view's settings and a dashboard pivot block's).
 */
import { X } from '@/items/icons/lucide';
import { liveFields, type BaseDoc, type DateBucket } from '@/items/bases/types';
import { Select } from '@frameer/components/ui';
import { isValueField, type ChartAgg } from '../charts/chartSpec';
import { Section } from '../panel/FieldSection';
import { SETTING_SELECT as SELECT } from '../panel/fieldPanelStyles';
import { isDateDim, isDimField, MAX_PIVOT_DIMS, MAX_PIVOT_MEASURES, newDim, PIVOT_LIMITS, type PivotDimSpec, type PivotShow, type PivotSpec } from './pivotSpec';

const ICON = 'flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';
const AGGS: { agg: ChartAgg; label: string }[] = [
  { agg: 'count', label: 'Count of rows' },
  { agg: 'sum', label: 'Sum' },
  { agg: 'average', label: 'Average' },
  { agg: 'median', label: 'Median' },
  { agg: 'min', label: 'Minimum' },
  { agg: 'max', label: 'Maximum' },
  { agg: 'countUnique', label: 'Unique values' },
  { agg: 'percentChecked', label: 'Percent checked' },
];
const SHOWS: { show: PivotShow; label: string }[] = [
  { show: 'value', label: 'Value' },
  { show: 'row', label: '% of row' },
  { show: 'col', label: '% of column' },
  { show: 'total', label: '% of total' },
];
const ORDERS = [
  { id: 'key:asc', label: 'A to Z' },
  { id: 'key:desc', label: 'Z to A' },
  { id: 'total:desc', label: 'Biggest first' },
  { id: 'total:asc', label: 'Smallest first' },
] as const;
const BUCKETS: DateBucket[] = ['day', 'week', 'month', 'quarter', 'year'];

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

interface Props {
  doc: BaseDoc;
  spec: PivotSpec;
  onChange: (change: (spec: PivotSpec) => PivotSpec) => void;
}

export function PivotSettings({ doc, spec, onChange }: Props) {
  const fields = liveFields(doc);
  const dimFields = fields.filter(isDimField);
  const full = spec.rows.length + spec.cols.length >= MAX_PIVOT_DIMS;

  const dimList = (kind: 'rows' | 'cols', title: string, limit: number) => {
    const dims = spec[kind];
    const set = (i: number, patch: Partial<PivotDimSpec>) => onChange((s) => ({ ...s, [kind]: s[kind].map((d, k) => (k === i ? { ...d, ...patch } : d)), collapsed: [] }));
    const canAdd = !full && (kind === 'cols' || dims.length < MAX_PIVOT_DIMS - 1);
    return (
      <Section label={title}>
        {dims.map((d, i) => {
          const f = doc.fields[d.field];
          return (
            <div key={`${d.field}.${i}`} className="flex flex-col gap-1.5 rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper-2)] p-2" data-testid={`pivot-${kind}-dim`}>
              <div className="flex items-center gap-1.5">
                <Select aria-label={`${title} field ${i + 1}`} className={`${SELECT} flex-1`} value={d.field} onChange={(v) => set(i, newDim(doc, v, d.limit))}>
                  {dimFields.map((x) => (
                    <Select.Option key={x.id} value={x.id}>
                      {x.name}
                    </Select.Option>
                  ))}
                </Select>
                <button type="button" aria-label={`Remove ${f?.name ?? 'field'} from ${title.toLowerCase()}`} className={ICON} onClick={() => onChange((s) => ({ ...s, [kind]: s[kind].filter((_, k) => k !== i), collapsed: [] }))}>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="flex items-center gap-1.5 pr-[34px]">
                {isDateDim(f) ? (
                  <Select aria-label={`${f?.name ?? 'Date'} by`} className={`${SELECT} flex-1`} value={d.bucket} onChange={(v) => set(i, { bucket: v as DateBucket })}>
                    {BUCKETS.map((b) => (
                      <Select.Option key={b} value={b}>
                        {b[0]?.toUpperCase()}
                        {b.slice(1)}
                      </Select.Option>
                    ))}
                  </Select>
                ) : null}
                <Select aria-label={`${f?.name ?? 'Field'} order`} className={`${SELECT} flex-1`} value={`${d.sort}:${d.dir}`} onChange={(v) => set(i, { sort: v.startsWith('total') ? 'total' : 'key', dir: v.endsWith('desc') ? 'desc' : 'asc' })}>
                  {ORDERS.map((o) => (
                    <Select.Option key={o.id} value={o.id}>
                      {o.label}
                    </Select.Option>
                  ))}
                </Select>
                <Select aria-label={`${f?.name ?? 'Field'} keys shown`} className={`${SELECT} flex-1`} value={String(d.limit)} onChange={(v) => set(i, { limit: Number(v) })}>
                  {[...new Set([...PIVOT_LIMITS, d.limit])].sort((a, b) => a - b).map((n) => (
                    <Select.Option key={n} value={String(n)}>
                      Top {n}
                    </Select.Option>
                  ))}
                </Select>
              </div>
            </div>
          );
        })}
        {canAdd ? (
          <Select aria-label={`Add a ${kind === 'rows' ? 'row' : 'column'} field`} className={`${SELECT} w-full`} value="" onChange={(v) => v && onChange((s) => ({ ...s, [kind]: [...s[kind], newDim(doc, v, limit)], collapsed: [] }))}>
            <Select.Option value="">{kind === 'rows' ? 'Add a row field' : 'Add a column field'}</Select.Option>
            {dimFields.map((x) => (
              <Select.Option key={x.id} value={x.id}>
                {x.name}
              </Select.Option>
            ))}
          </Select>
        ) : null}
      </Section>
    );
  };

  const values = (agg: ChartAgg) => fields.filter((f) => (agg === 'percentChecked' ? f.type === 'checkbox' : isValueField(f)));
  const setMeasure = (i: number, agg: ChartAgg, field: string) =>
    onChange((s) => ({ ...s, measures: s.measures.map((m, k) => (k === i ? { agg, field: agg === 'count' ? '' : values(agg).some((f) => f.id === field) ? field : (values(agg)[0]?.id ?? '') } : m)).filter((m) => m.agg === 'count' || m.field !== '') }));

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="pivot-settings">
      {dimList('rows', 'Rows', 50)}
      {dimList('cols', 'Columns', 20)}
      <Section label="Values">
        {spec.measures.map((m, i) => (
          <div key={i} className="flex items-center gap-1.5" data-testid="pivot-measure">
            <Select aria-label={`Value ${i + 1} calculation`} className={`${SELECT} flex-1`} value={m.agg} onChange={(v) => setMeasure(i, v as ChartAgg, m.field)}>
              {AGGS.filter((a) => a.agg === 'count' || values(a.agg).length > 0).map((a) => (
                <Select.Option key={a.agg} value={a.agg}>
                  {a.label}
                </Select.Option>
              ))}
            </Select>
            {m.agg !== 'count' ? (
              <Select aria-label={`Value ${i + 1} field`} className={`${SELECT} flex-1`} value={m.field} onChange={(v) => setMeasure(i, m.agg, v)}>
                {values(m.agg).map((f) => (
                  <Select.Option key={f.id} value={f.id}>
                    {f.name}
                  </Select.Option>
                ))}
              </Select>
            ) : null}
            {spec.measures.length > 1 ? (
              <button type="button" aria-label={`Remove value ${i + 1}`} className={ICON} onClick={() => onChange((s) => ({ ...s, measures: s.measures.filter((_, k) => k !== i) }))}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ))}
        {spec.measures.length < MAX_PIVOT_MEASURES ? (
          <button type="button" data-testid="pivot-add-measure" onClick={() => onChange((s) => ({ ...s, measures: [...s.measures, values('sum')[0] ? { agg: 'sum', field: values('sum')[0]?.id ?? '' } : { agg: 'count', field: '' }] }))} className="self-start rounded text-[13px] font-medium text-[var(--coral-ink)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            Add a value
          </button>
        ) : null}
      </Section>
      <Section label="Display">
        <label className="flex items-center justify-between gap-3 text-[13px] text-[var(--ink)]">
          <span>Show as</span>
          <Select aria-label="Show as" className={`${SELECT} w-40`} value={spec.show} onChange={(v) => onChange((s) => ({ ...s, show: v as PivotShow }))}>
            {SHOWS.map((o) => (
              <Select.Option key={o.show} value={o.show}>
                {o.label}
              </Select.Option>
            ))}
          </Select>
        </label>
        <Check label="Subtotals" checked={spec.subtotals} onChange={(v) => onChange((s) => ({ ...s, subtotals: v }))} />
        <Check label="Totals" checked={spec.totals} onChange={(v) => onChange((s) => ({ ...s, totals: v }))} />
        <Check label="Shade cells by value" checked={spec.heat} onChange={(v) => onChange((s) => ({ ...s, heat: v }))} />
      </Section>
    </div>
  );
}
