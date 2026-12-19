/**
 * @file ChartTable.tsx
 * @description The "View as table" form of a chart: the same model as a real table, categories down and series across, with row counts and percents. It is the accessible alternative to the drawing and the way to read exact values.
 * Used by: the chart panel.
 */
import type { FieldDef } from '@/items/bases/types';
import { formatPercent, formatValue, type ChartModel } from './chartModel';
import type { ChartSpec } from './chartSpec';

export function ChartTable({ model, spec, yField, onDrill }: { model: ChartModel; spec: ChartSpec; yField: FieldDef | undefined; onDrill: (cat: number, series: number) => void }) {
  const multi = model.series.length > 1;
  return (
    <div className="max-h-full overflow-auto" data-testid="chart-table">
      <table className="w-full border-collapse text-[13px]">
        <caption className="sr-only">{`${model.yLabel} by ${model.xLabel}`}</caption>
        <thead>
          <tr className="text-left text-[var(--ink-2)]">
            <th scope="col" className="border-b border-[var(--line)] px-2 py-1.5 font-medium">
              {model.xLabel || 'Group'}
            </th>
            {model.series.map((s) => (
              <th key={s.key} scope="col" className="border-b border-[var(--line)] px-2 py-1.5 text-right font-medium">
                {multi ? s.label : model.yLabel}
              </th>
            ))}
            {multi ? (
              <th scope="col" className="border-b border-[var(--line)] px-2 py-1.5 text-right font-medium">
                Total
              </th>
            ) : (
              <th scope="col" className="border-b border-[var(--line)] px-2 py-1.5 text-right font-medium">
                Share
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {model.categories.map((c, ci) => (
            <tr key={c.key} className="hover:bg-[var(--hover)]">
              <th scope="row" className="border-b border-[var(--line)] px-2 py-1.5 text-left font-normal text-[var(--ink)]">
                {c.label}
              </th>
              {model.series.map((s, si) => (
                <td key={s.key} className="border-b border-[var(--line)] px-2 py-1.5 text-right tabular-nums">
                  <button type="button" onClick={() => onDrill(ci, si)} className="rounded px-1 text-[var(--ink)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none" aria-label={`Show the rows of ${c.label}${multi ? `, ${s.label}` : ''}: ${formatValue(spec, yField, model.values[si]?.[ci] ?? 0)}`}>
                    {formatValue(spec, yField, model.values[si]?.[ci] ?? 0)}
                  </button>
                </td>
              ))}
              <td className="border-b border-[var(--line)] px-2 py-1.5 text-right tabular-nums text-[var(--ink-2)]">
                {multi ? formatValue(spec, yField, model.values.reduce((a, row) => a + (row[ci] ?? 0), 0)) : formatPercent(model.percents[0]?.[ci] ?? 0)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
