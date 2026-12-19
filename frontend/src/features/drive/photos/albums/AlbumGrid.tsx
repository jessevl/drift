/**
 * @file AlbumGrid.tsx
 * @description An album's photos in justified rows (the same layout as the timeline, so a photo keeps its shape), virtualized so a 100,000-photo album keeps a small DOM. Tiles select; in manual order they can be dragged in front of one another.
 * Used by: AlbumView.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Item } from "@/items/types";
import { aspectOf } from "../photoFacts";
import { layoutRows } from "../justify";
import { PhotoTile } from "../PhotoTile";
import { scaledTarget, type PhotoSize } from "@/lib/photosSize";
import { useItemStateStore } from "@/stores/itemStateStore";

const GAP = 4;
const TARGET_HEIGHT = 168;

interface AlbumGridProps {
  items: readonly Item[];
  scrollRef: RefObject<HTMLElement | null>;
  selected: ReadonlySet<string>;
  selecting: boolean;
  /** The thumbnail size step the timeline shares. */
  size: PhotoSize;
  onSelect: (item: Item) => void;
  /** Drag to reorder: the dragged photo goes in front of the one dropped on. Omitted when the order is not the person's. */
  onMoveBefore?: (id: string, before: string) => void;
  hasMore: boolean;
  onLoadMore: () => void;
}

export function AlbumGrid({
  items,
  scrollRef,
  selected,
  selecting,
  size,
  onSelect,
  onMoveBefore,
  hasMore,
  onLoadMore,
}: AlbumGridProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [dragging, setDragging] = useState<string | null>(null);
  // The same hearts as the timeline: a favourite shows its heart in an album too.
  const states = useItemStateStore((s) => s.byItem);
  const toggleStar = (item: Item) => void useItemStateStore.getState().setFlag(item.id, "starred", !useItemStateStore.getState().byItem[item.id]?.starred);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      setWidth(Math.floor(list.getBoundingClientRect().width));
      setScrollMargin(list.offsetTop);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  const rows = useMemo(
    () =>
      layoutRows(
        items.map((item) => ({ item, aspect: aspectOf(item) })),
        width,
        { targetHeight: scaledTarget(TARGET_HEIGHT, size, width), gap: GAP },
      ),
    [items, width, size],
  );
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (rows[index]?.height ?? 0) + GAP,
    overscan: 4,
    scrollMargin,
  });
  useEffect(() => virtualizer.measure(), [rows, virtualizer]);
  const visible = virtualizer.getVirtualItems();
  const last = visible[visible.length - 1]?.index ?? -1;
  useEffect(() => {
    if (hasMore && last >= rows.length - 6) onLoadMore();
  }, [hasMore, last, rows.length, onLoadMore]);

  // Not in manual order, a drag carries the photo (or the selection) to an album in the pane; in manual order it reorders.
  const dragItems = (item: Item): Item[] => (selected.has(item.id) ? items.filter((it) => selected.has(it.id)) : [item]);
  const total = rows.reduce((sum, row) => sum + row.height + GAP, 0);
  return (
    <div
      ref={listRef}
      role="grid"
      aria-label="Photos in the album"
      data-testid="album-grid"
      style={{ height: total }}
      className="relative"
    >
      {visible.map((v) => {
        const row = rows[v.index];
        if (!row) return null;
        return (
          <div
            key={v.key}
            role="row"
            data-testid="album-row"
            style={{
              transform: `translateY(${v.start - scrollMargin}px)`,
              height: row.height,
              gap: GAP,
            }}
            className="absolute left-0 top-0 flex w-full"
          >
            {row.items.map((entry, i) => {
              const item = entry.item;
              const w = row.widths[i] ?? 0;
              return (
                <div
                  key={item.id}
                  draggable={onMoveBefore !== undefined}
                  onDragStart={() => setDragging(item.id)}
                  onDragEnd={() => setDragging(null)}
                  onDragOver={(event) => {
                    if (dragging && dragging !== item.id) event.preventDefault();
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragging && dragging !== item.id) onMoveBefore?.(dragging, item.id);
                    setDragging(null);
                  }}
                  style={{ width: w, height: row.height }}
                  className={`flex-shrink-0 ${dragging === item.id ? "opacity-40" : ""}`}
                >
                  <PhotoTile
                    item={item}
                    width={w}
                    height={row.height}
                    selected={selected.has(item.id)}
                    selecting={selecting}
                    starred={states[item.id]?.starred === true}
                    onToggleStar={toggleStar}
                    tabStop={v.index === 0 && i === 0}
                    onOpen={() => undefined}
                    onSelect={onSelect}
                    {...(onMoveBefore ? {} : { dragItems })}
                  />
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
