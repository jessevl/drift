/**
 * @file layerMenu.tsx
 * @description The menu of a calendar event when the calendar shows two layers or more: Open, then "Move to <layer>" for every other layer, off with the reason where the move is refused (a read-only or computed field, or no date to move). Pure: it returns entries, so it is tested without the view.
 * Used by: the calendar view.
 */
import { ArrowRight, Maximize2 } from '@/items/icons/lucide';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import type { MenuEntry } from '@/items/ui/MenuList';
import { hasLayerValue, layerMoveRefusal } from './layerMove';

interface LayerMenuContext {
  layers: FieldDef[];
  onOpen: (rowId: string) => void;
  onMove: (row: BaseRow, from: number, to: number) => void;
}

/** An event's menu: Open, then "Move to <layer>" for every other layer, off with the reason where the move is refused. */
export function layerMenuEntries(row: BaseRow, layer: number, ctx: LayerMenuContext): MenuEntry[] {
  const entries: MenuEntry[] = [{ id: 'open', label: 'Open', icon: <Maximize2 className="h-4 w-4" strokeWidth={1.7} />, onSelect: () => ctx.onOpen(row.id) }];
  const from = ctx.layers[layer];
  if (!from) return entries;
  const empty = !hasLayerValue(row, from);
  ctx.layers.forEach((to, index) => {
    if (index === layer) return;
    const refusal = empty ? `No ${from.name} date` : layerMoveRefusal(from, to);
    entries.push({
      id: `layer-${to.id}`,
      label: `Move to ${to.name}`,
      icon: <ArrowRight className="h-4 w-4" strokeWidth={1.7} />,
      heading: entries.length === 1 ? 'Layer' : undefined,
      divider: entries.length === 1,
      disabled: refusal !== null,
      hint: refusal ?? undefined,
      onSelect: () => ctx.onMove(row, layer, index),
    });
  });
  return entries;
}
