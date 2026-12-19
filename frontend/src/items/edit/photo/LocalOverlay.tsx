/**
 * @file LocalOverlay.tsx
 * @description The heal and mask tools on the photo. Heal: a click adds a spot with an automatic source, each spot has a pin for where it is and one for where it takes its pixels from, and the selected one can be moved with the arrow keys or deleted. Masks: the selected mask's gradients have pins (a linear gradient's start and end, a radial gradient's centre and two radii), a brush paints strokes (stored as points, simplified when the stroke ends), and a colour range picks its colour with a click. Every position is kept in fractions of the original, so the overlay maps through the frame both ways; the overlay's on-screen rectangle carries the stage's zoom and pan, so the maths holds at any zoom. A pinch that starts during a drag puts back what the first finger did.
 * Used by: the photo editor (on PhotoStage, while the Heal or Masks tool is open).
 */
import { useRef, useState } from 'react';
import type { Rgba8 } from './engine/cpuRender';
import { frameScale, mapPoint, unmapPoint, type Frame } from './engine/geometry';
import { findHealSource } from './engine/heal';
import { MAX_POINTS, simplifyStroke, type BrushStroke, type MaskComponent } from './engine/local';
import type { Recipe } from './engine/recipe';
import type { Change } from './controls';
import { canAddSpot, KIND_LABELS, removeSpot, updateComponent, updateSpot, type LocalTools } from './localTools';
import { trackDrag } from './trackDrag';

interface LocalOverlayProps {
  tool: 'heal' | 'masks';
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  tools: LocalTools;
  /** The displayed frame, made for `proxy`. */
  frame: Frame;
  proxy: Rgba8;
  /** Picks the selected colour range's colour at a point of the screen. */
  onPickColor: (clientX: number, clientY: number) => void;
}

type Point = [number, number];

const PIN = 'absolute -ml-2 -mt-2 h-4 w-4 touch-none rounded-full border-2 outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

export function LocalOverlay({ tool, recipe, onChange, onCommit, tools, frame, proxy, onPickColor }: LocalOverlayProps) {
  const box = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const W = proxy.w;
  const H = proxy.h;
  const long = Math.max(W, H);
  const scale = frameScale(frame);
  const { selection, setSelection } = tools;

  /** Output units of a fraction position, and a fraction position of a pointer. */
  const out = (x: number, y: number): Point => unmapPoint(frame, x * W, y * H);
  const at = (e: { clientX: number; clientY: number }): Point => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return [0, 0];
    const [sx, sy] = mapPoint(frame, ((e.clientX - rect.left) / rect.width) * frame.outW, ((e.clientY - rect.top) / rect.height) * frame.outH);
    return [sx / W, sy / H];
  };
  const pct = ([x, y]: Point) => ({ left: `${(x / frame.outW) * 100}%`, top: `${(y / frame.outH) * 100}%` });

  /** Follows the pointer until it is released; `move` gets fraction positions. A pinch starting meanwhile puts the recipe back as it was. */
  const follow = (event: React.PointerEvent, move: (p: Point) => void, end: () => void = onCommit, undo: () => void = () => undefined) => {
    event.preventDefault();
    event.stopPropagation();
    const base = recipe;
    trackDrag(event, {
      move: (e) => move(at(e)),
      end,
      cancel: () => {
        undo();
        onChange(base, true);
        onCommit();
      },
    });
  };

  /** A draggable pin; the arrow keys nudge it by half a percent. */
  const pin = (key: string, label: string, p: Point, move: (p: Point) => void, options: { selected?: boolean; onSelect?: () => void; source?: boolean } = {}) => {
    const [ox, oy] = out(p[0], p[1]);
    return (
      <button
        key={key}
        type="button"
        aria-label={label}
        aria-pressed={options.onSelect ? options.selected === true : undefined}
        className={`${PIN} ${options.selected ? 'border-[var(--paper)] bg-[var(--coral)]' : options.source ? 'border-[var(--ink)] bg-[var(--paper)]' : 'border-[var(--paper)] bg-[var(--ink)]'}`}
        style={pct([ox, oy])}
        onPointerDown={(e) => {
          options.onSelect?.();
          follow(e, (q) => move(q));
        }}
        onKeyDown={(e) => {
          const d: Record<string, Point> = { ArrowLeft: [-0.005, 0], ArrowRight: [0.005, 0], ArrowUp: [0, -0.005], ArrowDown: [0, 0.005] };
          const step = d[e.key];
          if (!step) return;
          e.preventDefault();
          e.stopPropagation();
          move([p[0] + step[0], p[1] + step[1]]);
          onCommit();
        }}
      />
    );
  };

  // --- Heal ----------------------------------------------------------------------------------------------------------

  const addSpot = (e: React.PointerEvent) => {
    if (!canAddSpot(recipe)) return;
    const [x, y] = at(e);
    if (x < 0 || y < 0 || x > 1 || y > 1) return;
    const r = tools.heal.size / 100;
    const [sx, sy] = findHealSource(proxy, x * W, y * H, r * long);
    const spot = { mode: tools.heal.mode, x, y, sx: sx / W, sy: sy / H, r, feather: tools.heal.feather, opacity: tools.heal.opacity };
    // A step of its own when the pointer is released; a pinch beginning meanwhile takes it back.
    onChange({ ...recipe, heal: [...recipe.heal, spot] }, true);
    setSelection({ ...selection, spot: recipe.heal.length });
    follow(e, () => undefined, onCommit, () => setSelection({ ...selection }));
  };

  const healShapes = recipe.heal.map((s, i) => {
    const [tx, ty] = out(s.x, s.y);
    const [fx, fy] = out(s.sx, s.sy);
    const rad = (s.r * long) / scale;
    const stroke = i === selection.spot ? 'var(--coral)' : 'var(--paper)';
    return (
      <g key={i} stroke={stroke} fill="none" strokeWidth={1.5} vectorEffect="non-scaling-stroke">
        <circle cx={tx} cy={ty} r={rad} vectorEffect="non-scaling-stroke" />
        <circle cx={fx} cy={fy} r={rad} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        <line x1={tx} y1={ty} x2={fx} y2={fy} strokeOpacity={0.6} vectorEffect="non-scaling-stroke" />
      </g>
    );
  });
  const healPins = recipe.heal.flatMap((s, i) => {
    const select = () => setSelection({ ...selection, spot: i });
    const selected = i === selection.spot;
    return [
      pin(`t${i}`, `Spot ${i + 1}`, [s.x, s.y], ([x, y]) => onChange(updateSpot(recipe, i, (v) => ({ ...v, x: clamp01(x), y: clamp01(y) })), true), { selected, onSelect: select }),
      pin(`s${i}`, `Source of spot ${i + 1}`, [s.sx, s.sy], ([x, y]) => onChange(updateSpot(recipe, i, (v) => ({ ...v, sx: clamp01(x), sy: clamp01(y) })), true), { source: true, onSelect: select }),
    ];
  });

  // --- Masks ---------------------------------------------------------------------------------------------------------

  const maskIndex = selection.mask !== null && selection.mask < recipe.masks.length ? selection.mask : null;
  const mask = maskIndex !== null ? recipe.masks[maskIndex] : undefined;
  const compIndex = mask ? (selection.component !== null && selection.component < mask.components.length ? selection.component : mask.components.length - 1) : -1;
  const comp = mask?.components[compIndex];
  const setComp = (i: number, change: (c: MaskComponent) => MaskComponent, transient = true) => maskIndex !== null && onChange(updateComponent(recipe, maskIndex, i, change), transient);

  /** A polyline of source fractions, mapped to output units. */
  const path = (pts: Point[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${out(x, y).join(' ')}`).join(' ');

  const maskShapes: React.ReactNode[] = [];
  const maskPins: React.ReactNode[] = [];
  mask?.components.forEach((c, i) => {
    const color = i === compIndex ? 'var(--coral)' : 'var(--paper)';
    const name = KIND_LABELS[c.kind];
    if (c.kind === 'linear') {
      // The full-strength line through the start, the zero line through the end, across the whole picture.
      const dx = (c.x2 - c.x1) * W;
      const dy = (c.y2 - c.y1) * H;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * long * 2;
      const ny = (dx / len) * long * 2;
      const across = (x: number, y: number): Point[] => [
        [x + nx / W, y + ny / H],
        [x - nx / W, y - ny / H],
      ];
      maskShapes.push(
        <g key={i} stroke={color} fill="none" strokeWidth={1.5}>
          <path d={path(across(c.x1, c.y1))} vectorEffect="non-scaling-stroke" />
          <path d={path(across(c.x2, c.y2))} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
        </g>,
      );
      maskPins.push(
        pin(`l${i}a`, `${name}: full strength`, [c.x1, c.y1], ([x, y]) => setComp(i, (v) => ({ ...v, x1: x, y1: y }))),
        pin(`l${i}b`, `${name}: no effect`, [c.x2, c.y2], ([x, y]) => setComp(i, (v) => ({ ...v, x2: x, y2: y })), { source: true }),
      );
    } else if (c.kind === 'radial') {
      const a = (c.angle * Math.PI) / 180;
      const pointAt = (t: number, k = 1): Point => {
        const u = Math.cos(t) * c.rx * long * k;
        const v = Math.sin(t) * c.ry * long * k;
        return [c.cx + (u * Math.cos(a) - v * Math.sin(a)) / W, c.cy + (u * Math.sin(a) + v * Math.cos(a)) / H];
      };
      const ring = (k: number) => path(Array.from({ length: 65 }, (_, j) => pointAt((j / 64) * Math.PI * 2, k)));
      maskShapes.push(
        <g key={i} stroke={color} fill="none" strokeWidth={1.5}>
          <path d={ring(1)} vectorEffect="non-scaling-stroke" />
          <path d={ring(Math.max(0.01, 1 - c.feather / 100))} strokeDasharray="4 4" strokeOpacity={0.7} vectorEffect="non-scaling-stroke" />
        </g>,
      );
      maskPins.push(
        pin(`r${i}c`, `${name}: centre`, [c.cx, c.cy], ([x, y]) => setComp(i, (v) => ({ ...v, cx: x, cy: y }))),
        pin(
          `r${i}x`,
          `${name}: width and angle`,
          pointAt(0),
          ([x, y]) =>
            setComp(i, (v) => {
              if (v.kind !== 'radial') return v;
              const dx = (x - v.cx) * W;
              const dy = (y - v.cy) * H;
              return { ...v, rx: Math.max(0.005, Math.hypot(dx, dy) / long), angle: (Math.atan2(dy, dx) * 180) / Math.PI };
            }),
          { source: true },
        ),
        pin(
          `r${i}y`,
          `${name}: height`,
          pointAt(Math.PI / 2),
          ([x, y]) =>
            setComp(i, (v) => {
              if (v.kind !== 'radial') return v;
              const dx = (x - v.cx) * W;
              const dy = (y - v.cy) * H;
              const ang = (v.angle * Math.PI) / 180;
              return { ...v, ry: Math.max(0.005, Math.abs(-dx * Math.sin(ang) + dy * Math.cos(ang)) / long) };
            }),
          { source: true },
        ),
      );
    }
  });

  const painting = tool === 'masks' && comp?.kind === 'brush';
  const paint = (e: React.PointerEvent) => {
    if (maskIndex === null) return;
    const b = tools.brush;
    const size = b.size / 100;
    const stroke: BrushStroke = { erase: b.erase, size, feather: b.feather, flow: b.flow, points: [at(e)] };
    const base = recipe;
    const write = (s: BrushStroke, transient: boolean) =>
      onChange(updateComponent(base, maskIndex, compIndex, (c) => (c.kind === 'brush' ? { ...c, strokes: [...c.strokes, s] } : c)), transient);
    write(stroke, true);
    follow(
      e,
      (p) => {
        setCursor(p);
        const last = stroke.points[stroke.points.length - 1] ?? p;
        if (stroke.points.length >= MAX_POINTS || Math.hypot((p[0] - last[0]) * W, (p[1] - last[1]) * H) < size * long * 0.15) return;
        stroke.points = [...stroke.points, p];
        write(stroke, true);
      },
      () => {
        write({ ...stroke, points: simplifyStroke(stroke.points, size * 0.05, W / H) }, true);
        onCommit();
      },
    );
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (tool === 'heal') addSpot(e);
    else if (tools.pickingColor && comp?.kind === 'color') {
      onPickColor(e.clientX, e.clientY);
      tools.setPickingColor(false);
    } else if (painting) paint(e);
  };

  const brushRadius = (tools.brush.size / 100) * (long / scale);
  const cursorAt = cursor ? out(cursor[0], cursor[1]) : null;
  return (
    <div
      ref={box}
      data-testid="local-overlay"
      // One finger or the mouse draws here; the stage pans with Space, the middle button, two fingers or the wheel.
      data-no-pan
      className={`absolute inset-0 touch-none ${tool === 'heal' || painting || tools.pickingColor ? 'cursor-crosshair' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => painting && setCursor(at(e))}
      onPointerLeave={() => setCursor(null)}
      onKeyDown={(e) => {
        if (tool !== 'heal' || selection.spot === null || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
        e.preventDefault();
        e.stopPropagation();
        onChange(removeSpot(recipe, selection.spot));
        setSelection({ ...selection, spot: null });
      }}
    >
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${frame.outW} ${frame.outH}`} preserveAspectRatio="none">
        {tool === 'heal' ? healShapes : maskShapes}
        {painting && cursorAt ? <circle cx={cursorAt[0]} cy={cursorAt[1]} r={brushRadius} fill="none" stroke="var(--paper)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      {tool === 'heal' ? healPins : maskPins}
    </div>
  );
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
