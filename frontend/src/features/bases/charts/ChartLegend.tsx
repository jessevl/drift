/**
 * @file ChartLegend.tsx
 * @description The legend under a chart: one button per series or slice with its swatch (solid, or patterned like the chart when its Patterns option is on). Clicking an entry hides that group; clicking again brings it back. Text is in --ink on the card, so contrast does not depend on the series color.
 * Used by: the chart panel.
 */
import { SERIES_COUNT } from './patterns';

export interface LegendEntry {
  key: string;
  label: string;
  color: number;
  hidden: boolean;
}

export function ChartLegend({ entries, onToggle, patterns = false }: { entries: LegendEntry[]; onToggle: (key: string) => void; /** Draw the swatches with the chart's patterns. */ patterns?: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-1 gap-y-0.5 pt-2" aria-label="Legend" data-testid="chart-legend">
      {entries.map((e) => (
        <li key={e.key}>
          <button
            type="button"
            aria-pressed={!e.hidden}
            title={e.hidden ? `Show ${e.label}` : `Hide ${e.label}`}
            onClick={() => onToggle(e.key)}
            data-testid="chart-legend-item"
            className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${e.hidden ? 'text-[var(--ink-2)] line-through' : 'text-[var(--ink)]'}`}
          >
            <svg width="12" height="12" aria-hidden="true" focusable="false" className="flex-shrink-0">
              <defs>
                <pattern id={`lg-${e.color}`} width="6" height="6" patternUnits="userSpaceOnUse">
                  <rect width="6" height="6" style={{ fill: `var(--chart-${(e.color % SERIES_COUNT) + 1})` }} />
                  {patterns && e.color % SERIES_COUNT > 0 ? <path d="M-1,1 l2,-2 M0,6 l6,-6 M5,7 l2,-2" strokeWidth="1.4" style={{ stroke: 'var(--paper)' }} strokeOpacity="0.6" /> : null}
                </pattern>
              </defs>
              <rect width="12" height="12" rx="3" style={{ fill: e.hidden ? 'none' : `url(#lg-${e.color})`, stroke: `var(--chart-${(e.color % SERIES_COUNT) + 1})` }} strokeWidth="1.5" />
            </svg>
            {e.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
