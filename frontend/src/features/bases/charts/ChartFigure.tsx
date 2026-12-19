/**
 * @file ChartFigure.tsx
 * @description Draws a chart layout as SVG: grid, ticks, areas, lines, bars, donut slices, data labels and the reference line. Every data point is a focusable mark (one tab stop, arrow keys move across points, Enter drills down) with an accessible name, and hovering or focusing it shows a tooltip. Series differ by hue and by marker, and by pattern when the chart's Patterns option is on.
 * Used by: the chart panel.
 */
import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ChartModel } from './chartModel';
import type { ChartSpec } from './chartSpec';
import { ChartDefs } from './ChartDefs';
import { SERIES_COUNT, fillOf, markerPath } from './patterns';
import { neighbor, type Layout, type Mark } from './layout';

interface Props {
  layout: Layout;
  model: ChartModel;
  spec: ChartSpec;
  summary: string;
  /** Writes a value as the chart's measure shows it, for the tooltip's rows. */
  format: (value: number) => string;
  onDrill: (mark: Mark) => void;
}

const TEXT = { fontSize: 11, fontFamily: 'inherit' } as const;

export function ChartFigure({ layout, model, spec, summary, format, onDrill }: Props) {
  const uid = `c${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [active, setActive] = useState<string>('');
  const [hover, setHover] = useState<Mark | null>(null);
  const [focused, setFocused] = useState<string>('');
  const nodes = useRef(new Map<string, SVGElement>());
  const { marks } = layout;
  const donut = spec.type === 'donut';
  // Solid hue fills unless the chart asks for patterns (an accessibility option in its settings).
  const patterns = spec.style.patterns && (donut ? marks.length > 1 : model.series.length > 1 || (spec.style.colorByValue && marks.length > 1));
  const current = marks.find((m) => m.id === active) ?? marks[0];
  const tipMark = hover ?? marks.find((m) => m.id === focused) ?? null;
  // A category with several series lists them all in the tooltip, as the dashboard design draws it.
  const stackedTip = !donut && model.series.length > 1;

  const move = useCallback(
    (event: KeyboardEvent<SVGGElement>) => {
      if (!current) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onDrill(current);
        return;
      }
      const next = neighbor(marks, current, event.key, spec.type === 'barH', donut);
      if (!next) return;
      event.preventDefault();
      setActive(next.id);
      nodes.current.get(next.id)?.focus();
    },
    [current, marks, onDrill, spec.type, donut],
  );

  const props = (m: Mark) => ({
    ref: (el: SVGElement | null) => {
      if (el) nodes.current.set(m.id, el);
      else nodes.current.delete(m.id);
    },
    role: 'button' as const,
    tabIndex: current?.id === m.id ? 0 : -1,
    'aria-label': m.aria,
    'data-testid': 'chart-mark',
    'data-cat': m.title,
    className: 'cursor-pointer outline-none',
    onClick: () => {
      setActive(m.id);
      onDrill(m);
    },
    onMouseEnter: () => setHover(m),
    onMouseLeave: () => setHover(null),
    onFocus: () => {
      setActive(m.id);
      setFocused(m.id);
    },
    onBlur: () => setFocused(''),
    style: { fill: fillOf(uid, m.color, patterns), stroke: focused === m.id ? 'var(--ink)' : 'var(--paper)', strokeWidth: focused === m.id ? 2.5 : 1, opacity: hover && hover.id !== m.id ? 0.7 : 1 },
  });

  const labelled = useMemo(() => marks.filter((m) => m.text && m.text.value), [marks]);

  return (
    <div className="relative" style={{ width: layout.width, height: layout.height }} data-testid="chart-figure">
      <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} role="group" aria-label={summary} onKeyDown={move} style={{ display: 'block', overflow: 'visible' }}>
        <ChartDefs uid={uid} patterns={patterns} gradient={spec.style.gradient && spec.type === 'area'} />
        {layout.gridLines.map((g, i) => (
          <line key={i} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} style={{ stroke: 'var(--line)' }} strokeWidth="1" />
        ))}
        {!donut ? <line x1={layout.plot.left} y1={layout.plot.bottom} x2={layout.plot.right} y2={layout.plot.bottom} style={{ stroke: 'var(--line-2)' }} /> : null}
        {[...layout.xTicks, ...layout.yTicks].map((t, i) => (
          <text key={i} x={t.x} y={t.y} textAnchor={t.anchor} {...TEXT} style={{ fill: 'var(--ink-2)' }}>
            {t.text}
          </text>
        ))}
        {layout.axisNames.x ? (
          <text x={layout.axisNames.x.x} y={layout.axisNames.x.y} textAnchor="middle" {...TEXT} style={{ fill: 'var(--ink-2)' }}>
            {layout.axisNames.x.text}
          </text>
        ) : null}
        {layout.axisNames.y ? (
          <text x={layout.axisNames.y.x} y={layout.axisNames.y.y} textAnchor="middle" transform={`rotate(-90 ${layout.axisNames.y.x} ${layout.axisNames.y.y})`} {...TEXT} style={{ fill: 'var(--ink-2)' }}>
            {layout.axisNames.y.text}
          </text>
        ) : null}

        {layout.paths.map((p) => (
          <g key={p.series} aria-hidden="true">
            {p.area ? <path d={p.area} style={{ fill: spec.style.gradient ? `url(#${uid}-g${p.color % SERIES_COUNT})` : `var(--chart-${(p.color % SERIES_COUNT) + 1})`, opacity: spec.style.gradient ? 1 : 0.22 }} /> : null}
            <path d={p.line} fill="none" strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: `var(--chart-${(p.color % SERIES_COUNT) + 1})` }} />
          </g>
        ))}

        {layout.reference ? (
          <g aria-hidden="true">
            <line x1={layout.reference.x1} y1={layout.reference.y1} x2={layout.reference.x2} y2={layout.reference.y2} strokeDasharray="5 4" strokeWidth="1.5" style={{ stroke: 'var(--ink-2)' }} />
            {layout.reference.label ? (
              <text x={layout.reference.lx} y={layout.reference.ly} textAnchor={spec.type === 'barH' ? 'start' : 'end'} {...TEXT} style={{ fill: 'var(--ink-2)' }}>
                {layout.reference.label}
              </text>
            ) : null}
          </g>
        ) : null}

        {marks.map((m) => {
          const s = m.shape;
          const p = props(m);
          if (s.kind === 'rect') return <rect key={m.id} {...p} x={s.x} y={s.y} width={s.w} height={s.h} rx="2" />;
          if (s.kind === 'path') return <path key={m.id} {...p} d={s.d} strokeLinejoin="round" />;
          return <path key={m.id} {...p} d={markerPath(model.series.length > 1 ? m.series : 0, s.cx, s.cy, s.r)} style={{ ...p.style, fill: `var(--chart-${(m.color % SERIES_COUNT) + 1})`, strokeWidth: focused === m.id ? 2.5 : 1.5 }} />;
        })}

        {labelled.map((m) =>
          m.text ? (
            <text key={`l${m.id}`} x={m.text.x} y={m.text.y} textAnchor={m.text.anchor} {...TEXT} fontWeight={500} style={{ fill: 'var(--ink)' }} aria-hidden="true">
              {m.text.value}
            </text>
          ) : null,
        )}
        {layout.center ? (
          <g aria-hidden="true">
            <text x={layout.center.x} y={layout.center.y + 2} textAnchor="middle" fontSize={24} fontWeight={600} style={{ fill: 'var(--ink)' }}>
              {layout.center.value}
            </text>
            <text x={layout.center.x} y={layout.center.y + 20} textAnchor="middle" {...TEXT} style={{ fill: 'var(--ink-2)' }}>
              {layout.center.label}
            </text>
          </g>
        ) : null}
      </svg>
      {tipMark ? (
        <div
          role="presentation"
          data-testid="chart-tooltip"
          className="pointer-events-none absolute z-10 rounded-lg border border-[var(--line-2)] bg-[var(--paper)] px-2.5 py-1.5 text-xs text-[var(--ink)] shadow-[var(--shadow-pill)]"
          style={{ left: Math.min(Math.max(tipMark.ax, 60), layout.width - 60), top: Math.max(tipMark.ay - 8, 28), transform: 'translate(-50%, -100%)' }}
        >
          <div className="font-semibold">{tipMark.title}</div>
          {stackedTip ? (
            <div className="mt-1 flex min-w-[180px] flex-col gap-1">
              {model.series.map((s, si) => (
                <span key={s.key} className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-2.5 w-2.5 flex-none rounded-[3px]" style={{ background: `var(--chart-${(s.color % SERIES_COUNT) + 1})` }} />
                  <span className="flex-1 text-[var(--ink-2)]">{s.label}</span>
                  <span className="font-semibold tabular-nums">{format(model.values[si]?.[tipMark.cat] ?? 0)}</span>
                </span>
              ))}
            </div>
          ) : (
            <>
              {tipMark.seriesLabel ? <div className="text-[var(--ink-2)]">{tipMark.seriesLabel}</div> : null}
              <div>
                {tipMark.valueText} <span className="text-[var(--ink-2)]">· {tipMark.percentText}</span>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
