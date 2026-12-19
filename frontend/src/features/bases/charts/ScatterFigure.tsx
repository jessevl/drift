/**
 * @file ScatterFigure.tsx
 * @description Draws a scatter layout as SVG: grid, ticks, axis names and one focusable dot per row (one tab stop, arrow keys move in reading order, Enter shows the rows behind the dot). Groups differ by color and marker shape; the dot's radius shows the size field. Also exports the "View as table" form of the same points.
 * Used by: the chart panel.
 */
import { useCallback, useRef, useState, type KeyboardEvent } from 'react';
import { SERIES_COUNT, markerPath } from './patterns';
import { nextDot, type ScatterDot, type ScatterLayout } from './scatter';

const TEXT = { fontSize: 11, fontFamily: 'inherit' } as const;

interface Props {
  layout: ScatterLayout;
  summary: string;
  onDrill: (dot: ScatterDot) => void;
}

export function ScatterFigure({ layout, summary, onDrill }: Props) {
  const [active, setActive] = useState('');
  const [hover, setHover] = useState<ScatterDot | null>(null);
  const [focused, setFocused] = useState('');
  const nodes = useRef(new Map<string, SVGElement>());
  const { dots } = layout;
  const current = dots.find((d) => d.id === active) ?? dots[0];
  const tip = hover ?? dots.find((d) => d.id === focused) ?? null;
  const grouped = layout.legend.length > 1;

  const move = useCallback(
    (event: KeyboardEvent<SVGGElement>) => {
      if (!current) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onDrill(current);
        return;
      }
      const next = nextDot(dots, current, event.key);
      if (!next) return;
      event.preventDefault();
      setActive(next.id);
      nodes.current.get(next.id)?.focus();
    },
    [current, dots, onDrill],
  );

  return (
    <div className="relative" style={{ width: layout.width, height: layout.height }} data-testid="chart-figure">
      <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} role="group" aria-label={summary} onKeyDown={move} style={{ display: 'block', overflow: 'visible' }}>
        {layout.gridLines.map((g, i) => (
          <line key={i} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} style={{ stroke: 'var(--line)' }} strokeWidth="1" />
        ))}
        <line x1={layout.plot.left} y1={layout.plot.bottom} x2={layout.plot.right} y2={layout.plot.bottom} style={{ stroke: 'var(--line-2)' }} />
        <line x1={layout.plot.left} y1={layout.plot.top} x2={layout.plot.left} y2={layout.plot.bottom} style={{ stroke: 'var(--line-2)' }} />
        {layout.xTicks.map((t, i) => (
          <text key={`x${i}`} x={t.x} y={t.y} textAnchor="middle" {...TEXT} style={{ fill: 'var(--ink-2)' }}>
            {t.text}
          </text>
        ))}
        {layout.yTicks.map((t, i) => (
          <text key={`y${i}`} x={t.x} y={t.y} textAnchor="end" {...TEXT} style={{ fill: 'var(--ink-2)' }}>
            {t.text}
          </text>
        ))}
        <text x={(layout.plot.left + layout.plot.right) / 2} y={layout.height - 6} textAnchor="middle" {...TEXT} style={{ fill: 'var(--ink-2)' }}>
          {layout.xName}
        </text>
        <text x={12} y={(layout.plot.top + layout.plot.bottom) / 2} textAnchor="middle" transform={`rotate(-90 12 ${(layout.plot.top + layout.plot.bottom) / 2})`} {...TEXT} style={{ fill: 'var(--ink-2)' }}>
          {layout.yName}
        </text>
        {dots.map((d) => (
          <path
            key={d.id}
            ref={(el) => {
              if (el) nodes.current.set(d.id, el);
              else nodes.current.delete(d.id);
            }}
            role="button"
            tabIndex={current?.id === d.id ? 0 : -1}
            aria-label={`${d.aria}. Press Enter to see the rows.`}
            data-testid="chart-mark"
            className="cursor-pointer outline-none"
            d={markerPath(grouped ? d.color : 0, d.cx, d.cy, d.r)}
            onClick={() => {
              setActive(d.id);
              onDrill(d);
            }}
            onMouseEnter={() => setHover(d)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => {
              setActive(d.id);
              setFocused(d.id);
            }}
            onBlur={() => setFocused('')}
            style={{
              fill: `var(--chart-${(d.color % SERIES_COUNT) + 1})`,
              fillOpacity: 0.78,
              stroke: focused === d.id ? 'var(--ink)' : 'var(--paper)',
              strokeWidth: focused === d.id ? 2.5 : 1,
            }}
          />
        ))}
      </svg>
      {tip ? (
        <div
          role="presentation"
          data-testid="chart-tooltip"
          className="pointer-events-none absolute z-10 rounded-lg border border-[var(--line-2)] bg-[var(--paper)] px-2.5 py-1.5 text-xs text-[var(--ink)] shadow-[var(--shadow-pill)]"
          style={{
            left: Math.min(Math.max(tip.cx, 70), layout.width - 70),
            top: Math.max(tip.cy - tip.r - 6, 28),
            transform: 'translate(-50%, -100%)',
          }}
        >
          {tip.aria.split(', ').map((part) => (
            <div key={part}>{part}</div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The scatter's points as a real table (the accessible alternative to the drawing). */
export function ScatterTable({ layout, onDrill }: { layout: ScatterLayout; onDrill: (dot: ScatterDot) => void }) {
  const grouped = layout.legend.length > 1;
  const label = (key: string) => layout.legend.find((e) => e.key === key)?.label ?? '';
  return (
    <div className="max-h-full overflow-auto" data-testid="chart-table">
      <table className="w-full border-collapse text-[13px]">
        <caption className="sr-only">{`${layout.yName} against ${layout.xName}`}</caption>
        <thead>
          <tr className="text-left text-[var(--ink-2)]">
            <th scope="col" className="border-b border-[var(--line)] px-2 py-1.5 text-right font-medium">
              {layout.xName}
            </th>
            <th scope="col" className="border-b border-[var(--line)] px-2 py-1.5 text-right font-medium">
              {layout.yName}
            </th>
            {grouped ? (
              <th scope="col" className="border-b border-[var(--line)] px-2 py-1.5 font-medium">
                Group
              </th>
            ) : null}
            {layout.sizeName ? (
              <th scope="col" className="border-b border-[var(--line)] px-2 py-1.5 text-right font-medium">
                {layout.sizeName}
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {layout.dots.map((d) => (
            <tr key={d.id} className="hover:bg-[var(--hover)]">
              <td className="border-b border-[var(--line)] px-2 py-1.5 text-right tabular-nums">
                <button
                  type="button"
                  onClick={() => onDrill(d)}
                  aria-label={`Show the rows of ${d.aria}`}
                  className="rounded px-1 text-[var(--ink)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
                >
                  {d.x}
                </button>
              </td>
              <td className="border-b border-[var(--line)] px-2 py-1.5 text-right tabular-nums">{d.y}</td>
              {grouped ? <td className="border-b border-[var(--line)] px-2 py-1.5">{label(d.group) || 'No value'}</td> : null}
              {layout.sizeName ? <td className="border-b border-[var(--line)] px-2 py-1.5 text-right tabular-nums">{d.size ?? ''}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
