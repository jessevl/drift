/**
 * @file VisualMode.tsx
 * @description The Visual mode: tiles with large previews, grouped by how recently they changed (Today, Yesterday, This week, ...). A picture for media, the opening text for a page, the item's glass icon at 58% of the tile for the rest (folders, task lists, documents); a video shows its poster with a play mark and its length; the last editor sits at the end of the name. Only the lines in view are rendered.
 *
 * The listing is the "full" shape and sorted by change time, so the groups are runs of the list. A video scrubs on hover through its strip of frames (items/video).
 *
 * Used by: ChildrenView.
 */
import { memo, useMemo, useRef, useState, type RefObject } from 'react';
import { shownName } from '@/items/registry';
import { Play } from '@/items/icons/lucide';
import { ItemGlyph } from '@/items/ItemGlyph';
import { kindOf } from '@/items/filters';
import type { Item } from '@/items/types';
import { editorOf } from '@/items/ui/editedByLine';
import { groupByRecency } from '@/stores/selectors/recency';
import type { GridProps } from './ChildrenContext';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { EditableName, OfflineMark, RowMenuButton, SelectCheck, StarMark } from './parts';
import { Thumb } from './Thumb';
import { hasThumb } from './thumbSizes';
import { useElementWidth } from './useElementWidth';
import { useItemInteractions } from './useItemInteractions';
import { useVirtualRows, type ScrollApi } from './useVirtualRows';
import { VISUAL_GAP, visualLayout } from './visualLayout';
import { useChildren } from './ChildrenContext';
import { clockOf } from './videoClock';
import { VideoScrub } from '@/items/video/VideoScrub';
import { useVideoScrub } from '@/items/video/useVideoScrub';
import { useVideoStripBackfill } from '@/items/video/useVideoStripBackfill';

/** What the glass icon of an unpreviewed item measures, as a share of the tile's width. */
const GLYPH_SHARE = 0.58;

function Frame({ item, width }: { item: Item; width: number }) {
  const [failed, setFailed] = useState(false);
  const kind = kindOf(item);
  const glyph = <ItemGlyph item={item} size={Math.round(width * GLYPH_SHARE)} />;
  if (hasThumb(item) && !failed) {
    const length = kind === 'video' ? clockOf(item.meta) : null;
    return (
      <>
        <Thumb item={item} size="m" fallback={glyph} onFail={() => setFailed(true)} />
        {kind === 'video' ? (
          <span aria-hidden="true" className="absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--paper)] text-[var(--ink)] opacity-90">
            <Play className="h-4 w-4 fill-current" strokeWidth={1.7} />
          </span>
        ) : null}
        {length ? <span className="absolute bottom-2 right-2 rounded-full bg-[var(--ink)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--paper)] opacity-80">{length}</span> : null}
      </>
    );
  }
  if (item.excerpt) {
    return (
      <div className="flex h-full flex-col gap-1.5 bg-[var(--paper)] px-3.5 pt-4">
        <p className="truncate text-sm font-bold text-[var(--ink)]">{item.name.replace(/\.[^.]+$/, '')}</p>
        <p className="line-clamp-5 text-[11px] leading-[1.5] text-[var(--ink-2)]">{item.excerpt}</p>
      </div>
    );
  }
  return (
    <div className="flex h-full w-full items-center justify-center">
      {glyph}
    </div>
  );
}

const Tile = memo(function Tile({ item, width, picture }: { item: Item; width: number; picture: number }) {
  const { props, selected, dropHovered, ctx } = useItemInteractions(item);
  const editor = editorOf(item);
  const video = kindOf(item) === 'video';
  const picture_ = useRef<HTMLDivElement>(null);
  const scrub = useVideoScrub(video, picture_);
  useVideoStripBackfill(item, video);
  return (
    <div role="gridcell" data-tile="" {...props} style={{ width }} className="group/item relative flex flex-shrink-0 flex-col gap-2 text-[var(--ink)] outline-none">
      <div
        ref={picture_}
        {...scrub.handlers}
        style={{ height: picture }}
        className={`relative overflow-hidden rounded-[var(--radius-list)] bg-[var(--paper-2)] group-focus-visible/grid:group-data-[active=true]/item:shadow-[0_0_0_2px_var(--coral-line)] ${
          dropHovered ? 'shadow-[0_0_0_2px_var(--coral),0_0_0_7px_var(--coral-soft)]' : selected ? 'shadow-[0_0_0_2px_var(--coral),0_0_0_4px_var(--coral-soft)]' : 'border border-[var(--line)]'
        }`}
      >
        <Frame item={item} width={width} />
        {scrub.fraction !== null ? <VideoScrub item={item} fraction={scrub.fraction} /> : null}
        <SelectCheck name={shownName(item.name, item.type, ctx.names)} selected={selected} onToggle={() => ctx.toggle(item)} className="absolute left-2 top-2" />
        <RowMenuButton item={item} context={ctx.names} onOpen={(anchor) => ctx.openMenu(item, anchor)} className="absolute right-1.5 top-1.5 bg-[var(--paper)] opacity-0 shadow-[var(--shadow-pill)] transition-opacity duration-[var(--dur-quick)] group-hover/item:opacity-100" />
      </div>
      <div className="flex min-w-0 items-center gap-2 px-0.5">
        <ItemGlyph item={item} size="sm" />
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13.5px] font-medium">
          <EditableName item={item} context={ctx.names} />
          <StarMark starred={ctx.starred.has(item.id)} />
          <OfflineMark item={item} />
        </span>
        {editor !== '' ? <PersonAvatar userId={editor} size="sm" /> : null}
      </div>
    </div>
  );
});

interface VisualModeProps {
  items: readonly Item[];
  scrollRef: RefObject<HTMLElement | null>;
  api: RefObject<ScrollApi | null>;
  gridProps: GridProps;
  wrapperRef: RefObject<HTMLDivElement | null>;
  onNearEnd: () => void;
  scrollMargin: number;
}

export function VisualMode({ items, scrollRef, api, gridProps, wrapperRef, onNearEnd, scrollMargin }: VisualModeProps) {
  const { now } = useChildren();
  const width = useElementWidth(wrapperRef, 960);
  const layout = useMemo(() => visualLayout(groupByRecency(items, now), items, width), [items, now, width]);
  const sizeOf = useMemo(() => (line: number) => layout.lines[line]?.height ?? 0, [layout]);
  const lineOf = useMemo(() => (index: number) => layout.lineOf[index] ?? 0, [layout]);
  const { rows, total } = useVirtualRows({ count: layout.lines.length, size: sizeOf, scrollRef, columns: layout.columns, api, lineOf, onNearEnd, scrollMargin });

  return (
    <div ref={wrapperRef} {...gridProps} className="group/grid outline-none">
      <div role="rowgroup" style={{ height: total }} className="relative">
        {rows.map((row) => {
          const line = layout.lines[row.index];
          if (!line) return null;
          if (line.kind === 'heading') {
            return (
              <div key={line.id} role="row" style={{ height: line.height, transform: `translateY(${row.start}px)` }} className="absolute left-0 top-0 flex w-full items-end gap-2 pb-2">
                <div role="rowheader" className="flex items-end gap-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{line.label}</h2>
                  <span className="rounded-[6px] border border-[var(--line-2)] px-1.5 text-[11.5px] font-semibold tabular-nums text-[var(--ink-2)]">{line.count}</span>
                </div>
              </div>
            );
          }
          return (
            <div key={line.id} role="row" data-tile-row="" style={{ height: line.height - VISUAL_GAP, transform: `translateY(${row.start}px)`, gap: VISUAL_GAP }} className="absolute left-0 top-0 flex w-full">
              {line.indices.map((index) => {
                const item = items[index];
                return item ? <Tile key={item.id} item={item} width={layout.tileWidth} picture={layout.picture} /> : null;
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
