/**
 * @file TargetOverlay.tsx
 * @description The targeted adjustment on the photo: press on a colour and drag up or down to change it (its hue, saturation or luminance in the colour mixer, or its lightness in the B&W mixer). The bands under the pointer are found from the proxy's pixel (targetMath); the mixer shows the band that moves most, and a label by the pointer names it and its value. A grey spot says it has no colour to change. One drag is one undo step; changes are sent once per frame.
 * Used by: the photo editor (the Color tool, while the targeted adjustment is on).
 */
import { useRef, useState } from 'react';
import type { Change } from './controls';
import type { Band, Recipe } from './engine/recipe';
import type { PhotoSession } from './session';
import { useFrameBatch } from './tactile/gesture';
import { bandWeights, colorAt, dominantBand, proxyPoint, targetedRecipe, type TargetProp } from './tactile/targetMath';
import { BAND_LABELS, signed } from './tools';

interface TargetOverlayProps {
  session: PhotoSession;
  recipe: Recipe;
  prop: TargetProp;
  onChange: Change;
  onCommit: () => void;
  /** The band the drag moves most, for the mixer to show. */
  onBand: (band: Band) => void;
}

const PROP_LABELS: Record<TargetProp, string> = { h: 'Hue', s: 'Saturation', l: 'Luminance' };

export function TargetOverlay({ session, recipe, prop, onChange, onCommit, onBand }: TargetOverlayProps) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; start: Recipe; weights: number[] } | null>(null);
  const [label, setLabel] = useState<{ x: number; y: number; band: Band | null } | null>(null);
  const batch = useFrameBatch<Recipe>((r) => onChange(r, true));

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    const fx = (e.clientX - rect.left) / rect.width;
    const fy = (e.clientY - rect.top) / rect.height;
    const [sx, sy] = proxyPoint(recipe, session.proxy, fx, fy);
    const weights = bandWeights(colorAt(session.proxy, sx, sy, session.space, recipe.color.temp, recipe.color.tint));
    const band = dominantBand(weights);
    setLabel({ x: e.clientX - rect.left, y: e.clientY - rect.top, band });
    if (!band) return;
    onBand(band);
    box.current?.setPointerCapture?.(e.pointerId);
    drag.current = { y: e.clientY, start: recipe, weights };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) batch.push(targetedRecipe(d.start, d.weights, prop, e.clientY - d.y));
  };

  const end = () => {
    if (drag.current) {
      drag.current = null;
      batch.flush();
      onCommit();
    }
    setLabel(null);
  };

  const mono = recipe.profile === 'mono';
  const value = label?.band ? (mono ? recipe.bw[label.band] : recipe.mixer[label.band][prop]) : 0;
  return (
    <div
      ref={box}
      data-testid="target-overlay"
      // One finger or the mouse adjusts here; the stage pans with Space, the middle button, two fingers or the wheel.
      data-no-pan
      className="absolute inset-0 cursor-ns-resize touch-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {label ? (
        <span
          role="status"
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-[calc(100%+14px)] whitespace-nowrap rounded-full bg-[var(--paper)] px-2.5 py-1 text-xs text-[var(--ink)] shadow-[var(--shadow-float)]"
          style={{ left: label.x, top: label.y }}
        >
          {label.band ? (
            <>
              <span className="font-semibold">{BAND_LABELS[label.band]}</span> · {mono ? 'B&W' : PROP_LABELS[prop]} <span className="font-mono tabular-nums">{signed(value)}</span>
            </>
          ) : (
            'No colour here to change'
          )}
        </span>
      ) : null}
    </div>
  );
}
