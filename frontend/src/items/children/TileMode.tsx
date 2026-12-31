/**
 * @file TileMode.tsx
 * @description The grid mode: tiles with a picture (a 4:3 thumbnail, else the glyph), the name and one quiet line of metadata. Tiles flow into as many columns as fit; only the lines of tiles in view are rendered.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageCard.tsx
 *
 * Selected tiles get an inset coral ring; a folder tile that a drag hovers over gets a 2 px coral ring and a soft halo.
 * Used by: ChildrenView.
 */
import { memo, useState, type RefObject } from 'react';
import { ItemGlyph } from '@/items/ItemGlyph';
import { shownName, type ThumbSize } from '@/items/registry';
import { kindOf } from '@/items/filters';
import { kindLabel } from '@/items/glyphKinds';
import type { Item } from '@/items/types';
import { formatBytes, relativeTime } from '@/lib/format';
import type { GridProps } from './ChildrenContext';
import { NARROW_TILE, pictureHeight, TILE_GAP, tileLayout } from './layout';
import { EditableName, OfflineMark, RowMenuButton, SelectCheck, StarMark } from './parts';
import { EditingMark } from '../office/EditingMark';
import { nameHint } from './metaLine';
import { useItemInteractions } from './useItemInteractions';
import { Thumb } from './Thumb';
import { hasThumb, thumbSizeForWidth } from './thumbSizes';
import { useElementWidth } from './useElementWidth';
import { useVirtualRows, type ScrollApi } from './useVirtualRows';

/** The quiet line under a tile: kind, when it changed (its own element, so a snapshot can mask it), size. A narrow tile (a phone) has room for one fact: what a folder holds, else when it changed; the glyph shows the kind. */
function MetaLine({ item, now, narrow }: { item: Item; now: number; narrow: boolean }) {
  const hint = nameHint(item);
  if (narrow) {
    return <span className="truncate text-[12.5px] text-[var(--ink-2)]">{hint ?? (item.type === 'smart' ? 'Live' : <span data-testid="item-time">{relativeTime(item.updated, now)}</span>)}</span>;
  }
  return (
    <span className="truncate text-[12.5px] text-[var(--ink-2)]">
      {kindLabel(kindOf(item))} · {hint ? `${hint} · ` : ''}{item.type === 'smart' ? 'Live' : <span data-testid="item-time" className="inline-block min-w-[5.5rem] align-bottom">{relativeTime(item.updated, now)}</span>}
      {item.size > 0 && item.type !== 'smart' ? ` · ${formatBytes(item.size)}` : ''}
    </span>
  );
}

function Picture({ item, thumbSize }: { item: Item; thumbSize: ThumbSize }) {
  const [failed, setFailed] = useState(false);
  const glyph = <ItemGlyph item={item} size="lg" />;
  if (hasThumb(item) && !failed) return <Thumb item={item} size={thumbSize} fallback={glyph} onFail={() => setFailed(true)} />;
  return <div className="flex h-full w-full items-center justify-center">{glyph}</div>;
}

const Tile = memo(function Tile({ item, width, picture, thumbSize }: { item: Item; width: number; picture: number; thumbSize: ThumbSize }) {
  const { props, selected, dropHovered, dropOpening, ctx } = useItemInteractions(item);
  return (
    <div
      role="gridcell"
      data-tile=""
      {...props}
      style={{ width }}
      className={`group/item relative flex flex-shrink-0 flex-col rounded-[var(--radius-list)] p-1.5 text-[var(--ink)] outline-none group-focus-visible/grid:data-[active=true]:shadow-[inset_0_0_0_2px_var(--coral-line)] ${
        dropHovered
          ? 'bg-[var(--coral-soft)] shadow-[0_0_0_2px_var(--coral),0_0_0_7px_var(--coral-soft)]'
          : selected
            ? 'bg-[var(--coral-soft)] shadow-[inset_0_0_0_2px_var(--coral-line)]'
            : 'hover:bg-[var(--hover)]'
      }`}
    >
      <div style={{ height: picture }} className="relative overflow-hidden rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper-2)]">
        <Picture item={item} thumbSize={thumbSize} />
        {dropOpening ? (
          <span role="status" className="absolute inset-x-0 bottom-0 bg-[var(--coral-soft)] py-1 text-center text-xs font-semibold text-[var(--ink)] motion-safe:animate-pulse">
            Opening…
          </span>
        ) : null}
        <SelectCheck name={shownName(item.name, item.type, ctx.names)} selected={selected} onToggle={() => ctx.toggle(item)} className="absolute left-2 top-2" />
        <RowMenuButton item={item} context={ctx.names} onOpen={(anchor) => ctx.openMenu(item, anchor)} className="absolute right-1.5 top-1.5 bg-[var(--paper)] opacity-0 shadow-[var(--shadow-pill)] group-hover/item:opacity-100" />
      </div>
      <div className="flex min-w-0 flex-col px-1 pt-2">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <EditableName item={item} context={ctx.names} />
          <StarMark starred={ctx.starred.has(item.id)} />
          <OfflineMark item={item} />
<EditingMark itemId={item.id} />
        </span>
        <MetaLine item={item} now={ctx.now} narrow={width < NARROW_TILE} />
      </div>
    </div>
  );
});

interface TileModeProps {
  items: readonly Item[];
  scrollRef: RefObject<HTMLElement | null>;
  api: RefObject<ScrollApi | null>;
  gridProps: GridProps;
  wrapperRef: RefObject<HTMLDivElement | null>;
  onNearEnd: () => void;
  scrollMargin: number;
}

export function TileMode({ items, scrollRef, api, gridProps, wrapperRef, onNearEnd, scrollMargin }: TileModeProps) {
  const width = useElementWidth(wrapperRef, 960);
  const layout = tileLayout(width);
  const picture = pictureHeight(layout.tileWidth - 12);
  const thumbSize = thumbSizeForWidth(layout.tileWidth);
  const lines = Math.ceil(items.length / layout.columns);
  const { rows, total } = useVirtualRows({ count: lines, size: layout.lineHeight, scrollRef, columns: layout.columns, api, onNearEnd, scrollMargin });

  return (
    <div ref={wrapperRef} {...gridProps} className="group/grid outline-none">
      <div role="rowgroup" style={{ height: total }} className="relative">
        {rows.map((row) => (
          <div
            key={row.index}
            role="row"
            data-tile-row=""
            style={{ height: layout.lineHeight - TILE_GAP, transform: `translateY(${row.start}px)`, gap: TILE_GAP }}
            className="absolute left-0 top-0 flex w-full"
          >
            {items.slice(row.index * layout.columns, (row.index + 1) * layout.columns).map((item) => (
              <Tile key={item.id} item={item} width={layout.tileWidth} picture={picture} thumbSize={thumbSize} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
