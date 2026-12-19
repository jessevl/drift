/**
 * @file CurveSection.tsx
 * @description The tone curve: a point curve per channel (RGB, red, green and blue, chosen on a segmented control marked with each channel's colour) drawn monotone over that channel's histogram, and the master curve's four parametric regions. Press the graph to add a point and keep dragging to place it; drag a point to move it (each has a large invisible target); double-click a point or press Delete to remove it. The chosen point's input and output (0 to 255) show as steppers for exact values. Each point is a keyboard slider: up and down move its output, left and right its input (Shift by five times, Alt by one level). A drag is one undo step, sent once per frame.
 * Used by: the Curve tool (desktop panel and phone sheet).
 */
import { useRef, useState } from 'react';
import { Spline, Trash2 } from '@/items/icons/lucide';
import { monotoneCurve } from './engine/curve';
import type { Recipe } from './engine/recipe';
import { ActionButton, Group, Instruction, SliderRow, type Change } from './controls';
import { histogramPath, type Histogram } from './histogram';
import { useFrameBatch } from './tactile/gesture';
import { Segmented } from './tactile/Segmented';
import { Stepper } from './tactile/Stepper';
import { swatch } from './tactile/tracks';
import { CURVE_REGIONS } from './tools';
import { addPoint, movePoint, type Points } from './curvePoints';

type Channel = 'rgb' | 'r' | 'g' | 'b';
const CHANNELS: { id: Channel; label: string; color: string }[] = [
  { id: 'rgb', label: 'RGB', color: 'var(--ink)' },
  { id: 'r', label: 'Red', color: swatch(0.64, 0.2, 25) },
  { id: 'g', label: 'Green', color: swatch(0.7, 0.17, 145) },
  { id: 'b', label: 'Blue', color: swatch(0.62, 0.17, 255) },
];
const SIZE = 240;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const level = (v: number) => Math.round(v * 255);

interface CurveSectionProps {
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  phone?: boolean;
  histogram?: Histogram | null;
}

export function CurveSection({ recipe, onChange, onCommit, phone = false, histogram = null }: CurveSectionProps) {
  const [channel, setChannel] = useState<Channel>('rgb');
  const [selected, setSelected] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ i: number; rect: DOMRect; base: Points } | null>(null);
  const points = recipe.curve[channel];
  const info = CHANNELS.find((c) => c.id === channel) ?? CHANNELS[0];
  const color = info?.color ?? 'var(--ink)';
  const setPoints = (next: Points, transient = false) => onChange({ ...recipe, curve: { ...recipe.curve, [channel]: next } }, transient);
  const batch = useFrameBatch<Points>((next) => setPoints(next, true));
  const f = monotoneCurve(points);
  const path = Array.from({ length: 65 }, (_, i) => {
    const x = i / 64;
    return `${i === 0 ? 'M' : 'L'}${(x * SIZE).toFixed(1)} ${((1 - f(x)) * SIZE).toFixed(1)}`;
  }).join(' ');
  const counts = histogram ? (channel === 'rgb' ? histogram.luma : histogram[channel]) : null;
  const peak = counts ? Math.max(...counts) : 1;

  const unitAt = (rect: DOMRect, e: { clientX: number; clientY: number }): [number, number] => [clamp01((e.clientX - rect.left) / rect.width), clamp01(1 - (e.clientY - rect.top) / rect.height)];

  const startDrag = (i: number, base: Points, e: React.PointerEvent) => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    svg.current?.setPointerCapture?.(e.pointerId);
    drag.current = { i, rect, base };
    setSelected(i);
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const hit = (e.target as Element).closest('[data-point]');
    if (hit) {
      const i = Number(hit.getAttribute('data-point'));
      (hit as SVGGElement).focus({ preventScroll: true });
      startDrag(i, points, e);
      return;
    }
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const [x] = unitAt(rect, e);
    const added = addPoint(points, x, f(x));
    if (!added) return;
    setPoints(added.points, true);
    startDrag(added.index, added.points, e);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = unitAt(d.rect, e);
    batch.push(movePoint(d.base, d.i, x, y));
  };

  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    batch.flush();
    onCommit();
  };

  const remove = (i: number) => {
    if (i === 0 || i === points.length - 1) return;
    setPoints(points.filter((_, k) => k !== i));
    setSelected(null);
  };

  const chosen = selected !== null && selected < points.length ? selected : null;
  const point = chosen !== null ? points[chosen] : undefined;
  return (
    <div className="flex flex-col gap-2">
      <Instruction icon={Spline}>Press the curve to add a point and drag it: up brightens those tones, down darkens them. Double-click a point to remove it.</Instruction>
      <div className="px-1">
        <Segmented
          label="Curve channel"
          large={phone}
          options={CHANNELS.map((c) => ({ id: c.id, label: c.label, mark: <span aria-hidden="true" className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: c.color }} /> }))}
          value={channel}
          onChange={(c) => {
            setChannel(c);
            setSelected(null);
          }}
        />
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="group"
        aria-label={`Tone curve, ${info?.label ?? 'RGB'}. Press to add a point.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        className="mx-1 aspect-square cursor-crosshair touch-none overflow-visible rounded-[var(--radius-tab)] bg-[var(--paper-2)]"
        style={{ width: phone ? 'min(240px, 100%)' : 'calc(100% - 8px)', alignSelf: phone ? 'center' : undefined }}
      >
        {counts ? <path d={histogramPath(counts, peak, SIZE, SIZE)} fill={channel === 'rgb' ? 'var(--ink-3)' : color} opacity={0.22} /> : null}
        {[1, 2, 3].map((k) => (
          <g key={k} stroke="var(--line-2)" strokeWidth={1}>
            <line x1={(k * SIZE) / 4} y1={0} x2={(k * SIZE) / 4} y2={SIZE} />
            <line x1={0} y1={(k * SIZE) / 4} x2={SIZE} y2={(k * SIZE) / 4} />
          </g>
        ))}
        <line x1={0} y1={SIZE} x2={SIZE} y2={0} stroke="var(--ink-3)" strokeDasharray="3 4" strokeWidth={1} />
        <path d={path} fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
        {points.map(([x, y], i) => {
          const on = i === chosen;
          return (
            <g
              key={i}
              data-point={i}
              tabIndex={0}
              role="slider"
              aria-label={`Point ${i + 1}, input ${level(x)}`}
              aria-valuemin={0}
              aria-valuemax={255}
              aria-valuenow={level(y)}
              aria-valuetext={`Input ${level(x)}, output ${level(y)}`}
              onFocus={() => setSelected(i)}
              onDoubleClick={() => remove(i)}
              onKeyDown={(e) => {
                if (e.key === 'Delete' || e.key === 'Backspace') {
                  e.preventDefault();
                  e.stopPropagation();
                  remove(i);
                  return;
                }
                const step = e.altKey ? 1 / 255 : e.shiftKey ? 0.05 : 0.01;
                const by: Record<string, [number, number]> = { ArrowUp: [0, step], ArrowDown: [0, -step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] };
                const d = by[e.key];
                if (!d) return;
                e.preventDefault();
                e.stopPropagation();
                setPoints(movePoint(points, i, x + d[0], y + d[1]));
              }}
              className="cursor-grab outline-none"
            >
              <circle cx={x * SIZE} cy={(1 - y) * SIZE} r={phone ? 20 : 15} fill="transparent" />
              <circle cx={x * SIZE} cy={(1 - y) * SIZE} r={on ? 10 : 0} fill="none" stroke="var(--coral-line)" strokeWidth={3} />
              <circle cx={x * SIZE} cy={(1 - y) * SIZE} r={on ? 6.5 : 5.5} fill={on ? color : 'var(--paper)'} stroke={on ? 'var(--paper)' : color} strokeWidth={2} />
            </g>
          );
        })}
      </svg>
      {point && chosen !== null ? (
        <div className="flex flex-col gap-1.5 rounded-[var(--radius-tab)] bg-[var(--paper-2)] px-3 py-2" aria-label={`Point ${chosen + 1}`} role="group">
          <Stepper label="Input" value={level(point[0])} min={0} max={255} onValue={(v, t) => setPoints(movePoint(points, chosen, v / 255, point[1]), t)} onCommit={onCommit} large={phone} />
          <Stepper label="Output" value={level(point[1])} min={0} max={255} onValue={(v, t) => setPoints(movePoint(points, chosen, point[0], v / 255), t)} onCommit={onCommit} large={phone} />
          {chosen > 0 && chosen < points.length - 1 ? (
            <div>
              <ActionButton icon={Trash2} label="Remove point" onClick={() => remove(chosen)} />
            </div>
          ) : null}
        </div>
      ) : null}
      {channel === 'rgb' ? (
        <Group title="Regions" onReset={CURVE_REGIONS.some((d) => d.get(recipe) !== 0) ? () => onChange(CURVE_REGIONS.reduce((r, d) => d.set(r, 0), recipe)) : undefined}>
          {CURVE_REGIONS.map((def) => (
            <SliderRow key={def.id} def={def} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} />
          ))}
        </Group>
      ) : null}
    </div>
  );
}
