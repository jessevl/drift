/**
 * @file ChartSettings.tsx
 * @description The settings of one chart, as sections of the side panel's one scroll: type, X axis (field, date bucket, sort, omit zero), Y axis (aggregate, field, cumulative, start at the data), group by, style (height, grid, axis names, data labels, smoothing, gradient, color by value, legend, stacked or grouped bars, reference line, donut center) and a chart-level filter. Every control edits the `ChartSpec`; the chart redraws or refetches as needed.
 * Used by: the settings panel (a chart view's settings and a dashboard chart block's).
 */
import { liveFields, type BaseDoc } from '@/items/bases/types';
import { FilterPanel } from '../panels/FilterPanel';
import { Section } from '../panel/FieldSection';
import { SETTING_SELECT as SELECT } from '../panel/fieldPanelStyles';
import { ChartStyleSection, Check, Row } from './chartSettingsParts';
import { COMPARE_PERIODS, CHART_TYPES, isAxisField, isDateAxis, isValueField, type ChartAgg, type ChartSpec, type ChartType } from './chartSpec';
import { Select } from '@frameer/components/ui';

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

interface Props {
  doc: BaseDoc;
  spec: ChartSpec;
  onChange: (change: (spec: ChartSpec) => ChartSpec) => void;
}

export function ChartSettings({ doc, spec, onChange }: Props) {
  const fields = liveFields(doc);
  const axis = fields.filter(isAxisField);
  const values = fields.filter((f) => (spec.y.agg === 'percentChecked' ? f.type === 'checkbox' : isValueField(f)));
  const xf = doc.fields[spec.x.field];
  const number = spec.type === 'number';
  const scatter = spec.type === 'scatter';
  const numeric = fields.filter(isValueField);
  const dates = fields.filter(isDateAxis);
  const bars = spec.type === 'bar' || spec.type === 'barH';
  const series = !number && spec.type !== 'donut' && !scatter;
  const setStyle = (patch: Partial<ChartSpec['style']>) => onChange((s) => ({ ...s, style: { ...s.style, ...patch } }));
  const setX = (patch: Partial<ChartSpec['x']>) => onChange((s) => ({ ...s, x: { ...s.x, ...patch } }));
  const setY = (patch: Partial<ChartSpec['y']>) => onChange((s) => ({ ...s, y: { ...s.y, ...patch } }));

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="chart-settings">
      <Section label="Chart">
        <Row label="Title">
          <input value={spec.title} onChange={(e) => onChange((s) => ({ ...s, title: e.target.value }))} className={`${SELECT} w-48`} placeholder="Untitled chart" />
        </Row>
        <Row label="Type">
          <Select aria-label="Chart type" className={`${SELECT} w-48`} value={spec.type} onChange={(v) => onChange((s) => ({ ...s, type: v as ChartType }))}>
            {CHART_TYPES.map((t) => (
              <Select.Option key={t.type} value={t.type}>
                {t.label}
              </Select.Option>
            ))}
          </Select>
        </Row>
      </Section>

      {scatter ? (
        <Section label="Axes and dots">
          <Row label="X axis">
            <Select aria-label="Scatter X field" className={`${SELECT} w-48`} value={spec.x.field} onChange={(v) => setX({ field: v, hidden: [] })}>
              <Select.Option value="">Choose a number field</Select.Option>
              {numeric.map((f) => (
                <Select.Option key={f.id} value={f.id}>
                  {f.name}
                </Select.Option>
              ))}
            </Select>
          </Row>
          <Row label="Y axis">
            <Select aria-label="Scatter Y field" className={`${SELECT} w-48`} value={spec.y.field} onChange={(v) => setY({ field: v })}>
              <Select.Option value="">Choose a number field</Select.Option>
              {numeric.map((f) => (
                <Select.Option key={f.id} value={f.id}>
                  {f.name}
                </Select.Option>
              ))}
            </Select>
          </Row>
          <Row label="Color by">
            <Select
              aria-label="Scatter color field"
              className={`${SELECT} w-48`}
              value={spec.groupBy.field}
              onChange={(v) =>
                onChange((s) => ({
                  ...s,
                  groupBy: { field: v, hidden: [] },
                }))
              }
            >
              <Select.Option value="">None</Select.Option>
              {axis
                .filter((f) => f.id !== spec.x.field && !isDateAxis(f) && f.type !== 'multiSelect')
                .map((f) => (
                  <Select.Option key={f.id} value={f.id}>
                    {f.name}
                  </Select.Option>
                ))}
            </Select>
          </Row>
          <Row label="Size by">
            <Select aria-label="Scatter size field" className={`${SELECT} w-48`} value={spec.sizeField} onChange={(v) => onChange((s) => ({ ...s, sizeField: v }))}>
              <Select.Option value="">Equal dots</Select.Option>
              {numeric.map((f) => (
                <Select.Option key={f.id} value={f.id}>
                  {f.name}
                </Select.Option>
              ))}
            </Select>
          </Row>
        </Section>
      ) : null}

      {!number && !scatter ? (
        <Section label={spec.type === 'donut' ? 'Slices' : 'X axis'}>
          <Row label="Group by">
            <Select aria-label="X axis field" className={`${SELECT} w-48`} value={spec.x.field} onChange={(v) => setX({ field: v, hidden: [] })}>
              <Select.Option value="">Choose a field</Select.Option>
              {axis.map((f) => (
                <Select.Option key={f.id} value={f.id}>
                  {f.name}
                </Select.Option>
              ))}
            </Select>
          </Row>
          {isDateAxis(xf) ? (
            <Row label="Date by">
              <Select aria-label="Date bucket" className={`${SELECT} w-48`} value={spec.x.bucket} onChange={(v) => setX({ bucket: v as ChartSpec['x']['bucket'] })}>
                {['day', 'week', 'month', 'quarter', 'year'].map((b) => (
                  <Select.Option key={b} value={b}>
                    {b[0]?.toUpperCase()}
                    {b.slice(1)}
                  </Select.Option>
                ))}
              </Select>
            </Row>
          ) : null}
          <Row label="Sort">
            <Select aria-label="Sort groups" className={`${SELECT} w-48`} value={spec.x.sort} onChange={(v) => setX({ sort: v as ChartSpec['x']['sort'] })}>
              <Select.Option value="manual">Natural order</Select.Option>
              <Select.Option value="asc">Ascending</Select.Option>
              <Select.Option value="desc">Descending</Select.Option>
              <Select.Option value="value">By value, largest first</Select.Option>
            </Select>
          </Row>
          <Check label="Omit zero values" checked={spec.x.omitZero} onChange={(omitZero) => setX({ omitZero })} testId="chart-omit-zero" />
        </Section>
      ) : null}

      {!scatter ? (
        <Section label={number ? 'Value' : 'Y axis'}>
          <Row label="Measure">
            <Select
              aria-label="Measure"
              className={`${SELECT} w-48`}
              value={spec.y.agg}
              onChange={(v) =>
                setY({
                  agg: v as ChartAgg,
                  field: v === 'count' ? '' : spec.y.field,
                })
              }
            >
              {AGGS.map((a) => (
                <Select.Option key={a.agg} value={a.agg}>
                  {a.label}
                </Select.Option>
              ))}
            </Select>
          </Row>
          {spec.y.agg !== 'count' ? (
            <Row label="Of field">
              <Select aria-label="Measure field" className={`${SELECT} w-48`} value={spec.y.field} onChange={(v) => setY({ field: v })}>
                <Select.Option value="">Choose a field</Select.Option>
                {(spec.y.agg === 'countUnique' ? fields.filter(isAxisField) : values).map((f) => (
                  <Select.Option key={f.id} value={f.id}>
                    {f.name}
                  </Select.Option>
                ))}
              </Select>
            </Row>
          ) : null}
          {!number && !scatter ? <Check label="Cumulative" checked={spec.y.cumulative} onChange={(cumulative) => setY({ cumulative })} testId="chart-cumulative" /> : null}
          {bars || spec.type === 'line' || spec.type === 'area' ? <Check label="Start the axis at the data, not zero" checked={spec.y.omitZero} onChange={(omitZero) => setY({ omitZero })} /> : null}
        </Section>
      ) : null}

      {number ? (
        <Section label="Compare">
          <Row label="Date field">
            <Select
              aria-label="Compare date field"
              className={`${SELECT} w-48`}
              value={spec.compare.field}
              onChange={(v) =>
                onChange((s) => ({
                  ...s,
                  compare: { ...s.compare, field: v },
                }))
              }
            >
              <Select.Option value="">No comparison</Select.Option>
              {dates.map((f) => (
                <Select.Option key={f.id} value={f.id}>
                  {f.name}
                </Select.Option>
              ))}
            </Select>
          </Row>
          {spec.compare.field ? (
            <Row label="Compare this">
              <Select
                aria-label="Compare period"
                className={`${SELECT} w-48`}
                value={spec.compare.period}
                onChange={(v) =>
                  onChange((s) => ({
                    ...s,
                    compare: {
                      ...s.compare,
                      period: v as ChartSpec['compare']['period'],
                    },
                  }))
                }
              >
                {COMPARE_PERIODS.map((p) => (
                  <Select.Option key={p} value={p}>
                    {p[0]?.toUpperCase()}
                    {p.slice(1)} with the one before
                  </Select.Option>
                ))}
              </Select>
            </Row>
          ) : null}
        </Section>
      ) : null}

      {series ? (
        <Section label="Group by (series)">
          <Row label="Field">
            <Select
              aria-label="Series field"
              className={`${SELECT} w-48`}
              value={spec.groupBy.field}
              onChange={(v) =>
                onChange((s) => ({
                  ...s,
                  groupBy: { field: v, hidden: [] },
                }))
              }
            >
              <Select.Option value="">None</Select.Option>
              {axis
                .filter((f) => f.id !== spec.x.field && !isDateAxis(f))
                .map((f) => (
                  <Select.Option key={f.id} value={f.id}>
                    {f.name}
                  </Select.Option>
                ))}
            </Select>
          </Row>
          {bars && spec.groupBy.field ? (
            <Row label="Bars">
              <Select
                aria-label="Bar layout"
                className={`${SELECT} w-48`}
                value={spec.style.bars}
                onChange={(v) =>
                  setStyle({
                    bars: v as ChartSpec['style']['bars'],
                  })
                }
              >
                <Select.Option value="stacked">Stacked</Select.Option>
                <Select.Option value="grouped">Grouped</Select.Option>
              </Select>
            </Row>
          ) : null}
        </Section>
      ) : null}

      {!number ? <ChartStyleSection spec={spec} setStyle={setStyle} /> : null}

      <Section label="Filter this chart">
        <FilterPanel inline doc={doc} filter={spec.filter} onChange={(filter) => onChange((s) => ({ ...s, filter }))} />
      </Section>
    </div>
  );
}
