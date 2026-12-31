/**
 * @file PhoneRow.tsx
 * @description The row of the table mode on a phone: the glyph, the name, and one metadata line instead of columns, with a hairline that starts under the name. A tap opens (or toggles while a selection exists), a long press selects, a swipe left opens a tray of Star, Move and Delete. The `…` button (the action sheet) and the select circle are 44 px touch targets; the button is the keyboard and screen-reader way to every action the tray offers.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageRow.tsx (the mobile row)
 *
 * Used by: TableMode.
 */
import { memo, type ReactNode } from 'react';
import { shownName } from '@/items/registry';
import { hueVar } from '@frameer/lib/hues';
import { ArrowRight, Star, Trash2 } from '@/items/icons/lucide';
import { setStarred, trashItems } from '@/items/actions/operations';
import { useSwipeReveal } from '@/items/dnd/useSwipeReveal';
import { useLongPress } from '@frameer/hooks/useLongPress';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { ROW_HEIGHT } from './layout';
import { metaLineOf } from './metaLine';
import { EditableName, OfflineMark, RowMenuButton, SelectCheck, StarMark } from './parts';
import { EditingMark } from '../office/EditingMark';
import { useItemInteractions } from './useItemInteractions';

/** One 64 px action of the swipe tray, in the soft fill and ink of its hue so the label keeps 4.5:1 in both themes. */
function TrayButton({ tone, label, open, onPress, children }: { tone: 'orange' | 'blue' | 'red'; label: string; open: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      tabIndex={open ? 0 : -1}
      onClick={onPress}
      style={{ background: hueVar(tone, 'fill'), color: hueVar(tone, 'ink') }}
      className="flex w-16 flex-col items-center justify-center gap-[3px] text-[11.5px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
    >
      {children}
      {label}
    </button>
  );
}

export const PhoneRow = memo(function PhoneRow({ item, top }: { item: Item; top: number }) {
  const { props, selected, dropHovered, ctx } = useItemInteractions(item);
  const locked = item.system !== '';
  const starred = ctx.starred.has(item.id);
  const selecting = ctx.selected.size > 0;

  const swipe = useSwipeReveal(item.id);
  const press = useLongPress({ onLongPress: () => ctx.toggle(item) });

  const onClick = () => {
    if (press.consumeLongPress() || swipe.wasSwipe()) return;
    // A tap on an open row only closes its tray.
    if (swipe.open) return swipe.close();
    if (selecting) ctx.toggle(item);
    else ctx.open(item);
  };

  const act = (run: () => void) => () => {
    swipe.close();
    run();
  };

  return (
    <div
      role="row"
      // Drag and drop is for pointers; on a phone a long press selects, so the drag handlers stay off.
      id={props.id}
      data-item-id={props['data-item-id']}
      data-active={props['data-active']}
      aria-selected={props['aria-selected']}
      onClick={onClick}
      onContextMenu={(event) => event.preventDefault()}
      onTouchStart={(event) => {
        swipe.handlers.onTouchStart(event);
        press.longPressHandlers.onTouchStart(event);
      }}
      onTouchMove={(event) => {
        swipe.handlers.onTouchMove(event);
        press.longPressHandlers.onTouchMove(event);
      }}
      onTouchEnd={(event) => {
        swipe.handlers.onTouchEnd();
        press.longPressHandlers.onTouchEnd(event);
      }}
      onTouchCancel={() => {
        swipe.handlers.onTouchCancel();
        press.longPressHandlers.onTouchCancel();
      }}
      style={{ height: ROW_HEIGHT.phone, transform: `translateY(${top}px)`, touchAction: 'pan-y' }}
      className="absolute left-0 top-0 w-full select-none overflow-hidden text-sm text-[var(--ink)]"
    >
      {/* Hidden unless open or dragged: a selected row's coral wash is translucent, so a tray left drawn under it showed through after a long press. */}
      <div className={`absolute inset-y-0 right-0 flex ${swipe.revealing ? '' : 'invisible'}`} aria-hidden={!swipe.open}>
        <TrayButton tone="orange" label={starred ? 'Unstar' : 'Star'} open={swipe.open} onPress={act(() => void setStarred([item], !starred))}>
          <Star className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
        </TrayButton>
        <TrayButton tone="blue" label="Move" open={swipe.open} onPress={act(() => useDestinationPickerStore.getState().request('move', [item]))}>
          <ArrowRight className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
        </TrayButton>
        {locked ? null : (
          <TrayButton tone="red" label="Delete" open={swipe.open} onPress={act(() => void trashItems([item]))}>
            <Trash2 className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </TrayButton>
        )}
      </div>
      <div
        style={swipe.contentStyle}
        // The content covers the tray, so its fill is opaque: the coral wash is laid over the paper, not instead of it.
        className={`relative flex h-full items-center gap-3 bg-[var(--paper)] pl-4 pr-1.5 ${dropHovered || selected ? 'bg-[image:linear-gradient(var(--coral-soft),var(--coral-soft))]' : ''}`}
      >
        <div role="gridcell" className="flex h-full min-w-0 flex-1 items-center gap-3.5">
          {selecting ? (
            <SelectCheck name={shownName(item.name, item.type, ctx.names)} selected={selected} onToggle={() => ctx.toggle(item)} touchBox className="-m-3 !opacity-100" />
          ) : null}
          <ItemGlyph item={item} size={34} />
          {/* The hairline starts under the name and runs to the row's edge (the row clips it), so the glyphs stand free. */}
          <div className="relative flex min-w-0 flex-1 flex-col justify-center self-stretch after:absolute after:bottom-0 after:left-0 after:h-px after:w-screen after:bg-[var(--line)]">
            <span className="flex min-w-0 items-center gap-1.5 font-medium">
              <EditableName item={item} context={ctx.names} />
              <StarMark starred={starred} />
              <OfflineMark item={item} />
<EditingMark itemId={item.id} />
            </span>
            <span data-testid="item-time" className="truncate text-[12.5px] text-[var(--ink-2)]">
              {metaLineOf(item, ctx.now)}
            </span>
          </div>
        </div>
        <div role="gridcell" className="flex-shrink-0">
          <RowMenuButton item={item} context={ctx.names} onOpen={(anchor) => ctx.openMenu(item, anchor)} className="!h-11 !w-11" />
        </div>
      </div>
    </div>
  );
});
