/**
 * @file CalendarLayers.tsx
 * @description The calendar's layer legend: the date fields it shows (each in its layer's hue), which turn into drop targets while an event is dragged ("Move to Start"; a read-only or computed field says why it refuses), with a hint for the Shift-drop when there are exactly two. Shown only when the calendar has two layers or more.
 * Used by: the calendar view.
 */
import { useState } from 'react';
import { ArrowRight } from '@/items/icons/lucide';
import { hueAt, hueChipStyle, hueVar } from '@frameer/lib/hues';
import type { FieldDef } from '@/items/bases/types';
import { layerMoveRefusal, otherLayer } from './layerMove';

/** The event being dragged, as the legend needs it: its layer, and whether it has a date there to move. */
export interface LayerDrag {
  layer: number;
  movable: boolean;
}

interface LegendProps {
  layers: FieldDef[];
  drag: LayerDrag | null;
  /** Conditional colors tint the events, so the layer hue is not what the chips show. */
  tinted: boolean;
  onDropLayer: (layer: number) => void;
}

export function CalendarLayerLegend({ layers, drag, tinted, onDropLayer }: LegendProps) {
  const [hover, setHover] = useState<number | null>(null);
  // A drag that ended elsewhere leaves no highlight for the next one.
  if (!drag && hover !== null) setHover(null);
  if (layers.length < 2) return null;
  const source = drag?.movable ? layers[drag.layer] : undefined;
  const shiftTarget = drag?.movable ? otherLayer(layers.length, drag.layer) : null;
  const shiftField = shiftTarget === null ? undefined : layers[shiftTarget];
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="calendar-layers">
      <ul aria-label="Layers" className="flex flex-wrap items-center gap-1.5">
        {layers.map((field, layer) => {
          const target = source && drag && layer !== drag.layer;
          const refusal = target ? layerMoveRefusal(source, field) : null;
          const open = target && refusal === null;
          const over = open && hover === layer;
          return (
            <li
              key={field.id}
              data-testid="calendar-layer"
              data-layer={layer}
              aria-disabled={target && refusal !== null ? true : undefined}
              onDragOver={(e) => {
                if (!open) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (hover !== layer) setHover(layer);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(null);
              }}
              onDrop={(e) => {
                if (!open) return;
                e.preventDefault();
                setHover(null);
                onDropLayer(layer);
              }}
              style={tinted || target ? undefined : hueChipStyle(hueAt(layer))}
              className={`flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium ${
                over
                  ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)] ring-2 ring-[var(--coral)]'
                  : open
                    ? 'border border-dashed border-[var(--coral-line)] bg-[var(--paper)] text-[var(--ink)]'
                    : target
                      ? 'cursor-not-allowed border border-dashed border-[var(--line-2)] bg-[var(--paper-2)] text-[var(--ink-2)]'
                      : tinted
                        ? 'border border-[var(--line-2)] text-[var(--ink-2)]'
                        : ''
              }`}
            >
              {target ? (
                <>
                  {open ? <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                  {refusal ?? `Move to ${field.name}`}
                </>
              ) : (
                <>
                  {tinted ? <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: hueVar(hueAt(layer), 'stroke') }} /> : null}
                  {field.name}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {source && shiftField && layerMoveRefusal(source, shiftField) === null ? (
        <span className="text-xs text-[var(--ink-2)]" data-testid="calendar-layer-hint">
          Shift+drop on a day moves it to {shiftField.name}
        </span>
      ) : null}
    </div>
  );
}
