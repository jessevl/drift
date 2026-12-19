/**
 * @file chartSettingsParts.tsx
 * @description The pieces of a chart's settings: a labelled row, a check row, and the Style section (height, grid lines, data labels, axis names, smoothing, gradient, color by value, the donut's center, patterns, legend and a reference line).
 * Used by: ChartSettings.
 */
import type { ReactNode } from 'react';
import { Select } from '@frameer/components/ui';
import { Section } from '../panel/FieldSection';
import { SETTING_SELECT as SELECT } from '../panel/fieldPanelStyles';
import type { ChartSpec } from './chartSpec';

/** A setting's name on the left, its control on the right. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-h-8 items-center justify-between gap-3 text-[13px] text-[var(--ink)]">
      <span className="min-w-0">{label}</span>
      {children}
    </label>
  );
}

export function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <label className="flex min-h-7 items-center gap-2 text-[13px] text-[var(--ink)]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

/** How the chart looks; a number chart has none of it. */
export function ChartStyleSection({ spec, setStyle }: { spec: ChartSpec; setStyle: (patch: Partial<ChartSpec['style']>) => void }) {
  const scatter = spec.type === 'scatter';
  const bars = spec.type === 'bar' || spec.type === 'barH';
  return (
    <Section label="Style">
      <Row label="Height">
        <Select
          aria-label="Chart height"
          className={`${SELECT} w-48`}
          value={spec.style.height}
          onChange={(v) =>
            setStyle({
              height: v as ChartSpec['style']['height'],
            })
          }
        >
          {['S', 'M', 'L', 'XL'].map((h) => (
            <Select.Option key={h} value={h}>
              {h}
            </Select.Option>
          ))}
        </Select>
      </Row>
      {spec.type !== 'donut' ? (
        <Row label="Grid lines">
          <Select
            aria-label="Grid lines"
            className={`${SELECT} w-48`}
            value={spec.style.grid}
            onChange={(v) =>
              setStyle({
                grid: v as ChartSpec['style']['grid'],
              })
            }
          >
            <Select.Option value="none">None</Select.Option>
            <Select.Option value="horizontal">Horizontal</Select.Option>
            <Select.Option value="vertical">Vertical</Select.Option>
            <Select.Option value="both">Both</Select.Option>
          </Select>
        </Row>
      ) : null}
      {!scatter ? (
        <Row label="Data labels">
          <Select
            aria-label="Data labels"
            className={`${SELECT} w-48`}
            value={spec.style.dataLabels}
            onChange={(v) =>
              setStyle({
                dataLabels: v as ChartSpec['style']['dataLabels'],
              })
            }
          >
            <Select.Option value="none">None</Select.Option>
            <Select.Option value="value">Value</Select.Option>
            <Select.Option value="percent">Percent</Select.Option>
            <Select.Option value="name">Name</Select.Option>
          </Select>
        </Row>
      ) : null}
      {spec.type !== 'donut' && !scatter ? <Check label="Axis names" checked={spec.style.axisNames} onChange={(axisNames) => setStyle({ axisNames })} testId="chart-axis-names" /> : null}
      {spec.type === 'line' || spec.type === 'area' ? <Check label="Smooth lines" checked={spec.style.smooth} onChange={(smooth) => setStyle({ smooth })} testId="chart-smooth" /> : null}
      {spec.type === 'area' ? <Check label="Gradient fill" checked={spec.style.gradient} onChange={(gradient) => setStyle({ gradient })} /> : null}
      {bars && !spec.groupBy.field ? <Check label="Color by value" checked={spec.style.colorByValue} onChange={(colorByValue) => setStyle({ colorByValue })} testId="chart-color-by-value" /> : null}
      {spec.type === 'donut' ? <Check label="Show the total in the center" checked={spec.style.centerValue} onChange={(centerValue) => setStyle({ centerValue })} /> : null}
      <Check label="Patterns (tell series apart without color)" checked={spec.style.patterns} onChange={(patterns) => setStyle({ patterns })} testId="chart-patterns" />
      <Check label="Legend" checked={spec.style.legend} onChange={(legend) => setStyle({ legend })} testId="chart-legend-toggle" />
      {spec.type !== 'donut' && !scatter ? (
        <div className="flex items-center gap-2">
          <span className="flex-shrink-0 text-[13px] text-[var(--ink)]">Reference line</span>
          <input
            type="number"
            aria-label="Reference line value"
            placeholder="Value"
            className={`${SELECT} w-20`}
            value={spec.style.referenceLine.value ?? ''}
            onChange={(e) =>
              setStyle({
                referenceLine: {
                  ...spec.style.referenceLine,
                  value: e.target.value === '' ? null : Number(e.target.value),
                },
              })
            }
          />
          <input
            aria-label="Reference line label"
            placeholder="Label"
            className={`${SELECT} min-w-0 flex-1`}
            value={spec.style.referenceLine.label}
            onChange={(e) =>
              setStyle({
                referenceLine: {
                  ...spec.style.referenceLine,
                  label: e.target.value,
                },
              })
            }
          />
        </div>
      ) : null}
    </Section>
  );
}
