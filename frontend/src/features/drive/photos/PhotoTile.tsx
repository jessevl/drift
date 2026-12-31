/**
 * @file PhotoTile.tsx
 * @description One photo or video in a justified row: the thumbnail at its row's exact size (a video without one yet shows a clay film reel), a select circle on the top left (revealed on hover and focus, always while selecting), a favourite heart at the bottom left (it pops with a small burst when switched on, see FavoriteHeart), a duration badge on videos, and an inset coral ring when selected. Its corners are 6 px unless the list sets `--tile-radius` (0 where rows run edge to edge). The tile is a real link to the photo (Quick Look) and the grid's roving-tabindex stop.
 *
 * Used by: PhotosView.
 */
import { memo, useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { usePrefersReducedMotion } from "@frameer/hooks/useMobileDetection";
import { Check } from "@/items/icons/lucide";
import { LivePhoto } from "@/items/icons/LivePhotoIcon";
import { AppLink } from "@frameer/shell/AppLink";
import { Thumb } from "@/items/children/Thumb";
import { hasThumb, thumbSizeForWidth } from "@/items/children/thumbSizes";
import { dragSourceProps } from "@/items/dnd/useItemDnd";
import { itemHref } from "@/items/hrefs";
import { ItemGlyph } from "@/items/ItemGlyph";
import { useTouchSelect } from "./useTouchSelect";
import type { Item } from "@/items/types";
import { FavoriteHeart } from "./FavoriteHeart";
import { VideoScrub } from "@/items/video/VideoScrub";
import { useVideoScrub } from "@/items/video/useVideoScrub";
import { useVideoStripBackfill } from "@/items/video/useVideoStripBackfill";
import { durationOf, formatDuration, isVideo } from "./photoFacts";
import { VideoReel } from "@/items/pictures/LazyPictures";
import { LiveClip } from "./LiveClip";
import { burstCount, isLivePhoto, tileLabel } from "@/items/live/liveFacts";
import { cancelWarmOnPress, warmOnPress } from "@/items/quicklook/preload";

/** How long a pointer rests (mouse) or a finger is held (touch) on a live photo before it plays. */
const HOVER_PLAY_MS = 300;
const HOLD_PLAY_MS = 250;

export interface PhotoTileProps {
  item: Item;
  width: number;
  height: number;
  selected: boolean;
  /** Something is selected (or Select is on): clicks toggle, and every circle shows. */
  selecting: boolean;
  starred: boolean;
  /** The grid's one tab stop. */
  tabStop: boolean;
  onOpen: (item: Item, event: MouseEvent) => void;
  onSelect: (item: Item, event: MouseEvent) => void;
  /** Without it no heart is drawn (an album view does not show the person's favourites). */
  onToggleStar?: (item: Item) => void;
  /** What a drag of this tile carries: the whole selection when the tile is part of it. Without it the tile is not draggable. */
  dragItems?: (item: Item) => Item[];
}

export const PhotoTile = memo(function PhotoTile({
  item,
  width,
  height,
  selected,
  selecting,
  starred,
  tabStop,
  onOpen,
  onSelect,
  onToggleStar,
  dragItems,
}: PhotoTileProps) {
  const video = isVideo(item);
  const duration = video ? durationOf(item) : null;
  const circleVisible = selecting || selected;
  // Right click opens the photo menu (on the whole selection when this photo is part of it); a touch long press selects.
  const menuItems = useCallback(() => (dragItems ? dragItems(item) : [item]), [dragItems, item]);
  const live = isLivePhoto(item);
  const tile = useRef<HTMLDivElement>(null);
  // A video scrubs under the pointer (a live photo plays instead: different kind, same gesture).
  const scrub = useVideoScrub(video && !isLivePhoto(item), tile);
  useVideoStripBackfill(item, video);
  const burst = burstCount(item);
  const reducedMotion = usePrefersReducedMotion();
  // Live photos play on hover (mouse) or press-and-hold (touch); with reduced motion they never autoplay and keep the badge.
  const canPlay = live && !reducedMotion;
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setPlaying(false);
  }, []);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const start = (event: PointerEvent, delay: number, kind: "mouse" | "touch") => {
    if (!canPlay || (event.pointerType === "mouse") !== (kind === "mouse")) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setPlaying(true), delay);
  };
  // A live photo's clip plays under a held finger from 250 ms; held on to 500 ms the press selects instead and the clip stops.
  const menu = useTouchSelect(item, menuItems, stop);

  return (
    <div
      ref={tile}
      role="gridcell"
      data-testid="photo-tile"
      data-photo-id={item.id}
      data-selected={selected}
      style={{ width, height }}
      {...menu}
      onPointerEnter={(event) => {
        start(event, HOVER_PLAY_MS, "mouse");
        scrub.handlers.onPointerEnter?.(event);
      }}
      onPointerMove={scrub.handlers.onPointerMove}
      onPointerLeave={(event) => {
        cancelWarmOnPress();
        stop();
        scrub.handlers.onPointerLeave?.(event);
      }}
      onPointerDown={(event) => {
        warmOnPress(item);
        start(event, HOLD_PLAY_MS, "touch");
        scrub.handlers.onPointerDown?.(event);
      }}
      onPointerUp={(event) => {
        stop();
        scrub.handlers.onPointerUp?.(event);
      }}
      onPointerCancel={(event) => {
        stop();
        scrub.handlers.onPointerCancel?.(event);
      }}
      {...(dragItems ? dragSourceProps(item, dragItems) : {})}
      className="group relative flex-shrink-0 overflow-hidden rounded-[var(--tile-radius,6px)] bg-[var(--paper-3)]"
    >
      <AppLink
        href={itemHref(item.id)}
        aria-label={tileLabel(item)}
        tabIndex={tabStop ? 0 : -1}
        data-photo-link
        draggable={false}
        onClick={(event) => {
          // A modified click selects (shift: a range) instead of opening; so does any click while selecting.
          if (selecting || event.shiftKey || event.metaKey || event.ctrlKey) {
            event.preventDefault();
            onSelect(item, event);
          } else onOpen(item, event);
        }}
        className={`absolute block outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] ${
          // A burst is drawn as a stack: the cover sits a little above its two edges.
          burst > 0 ? "inset-x-0 top-0 bottom-[7px] overflow-hidden rounded-[var(--tile-radius,6px)]" : "inset-0"
        }`}
      >
        {hasThumb(item) ? (
          <Thumb item={item} size={thumbSizeForWidth(width)} />
        ) : (
          <span className="flex h-full w-full items-center justify-center">
            {/* A video without a thumbnail yet shows a film reel; anything else its glyph. */}
            {video ? <VideoReel className="h-[56%] w-[64%]" /> : <ItemGlyph item={item} size={height < 120 ? "md" : "lg"} />}
          </span>
        )}
      </AppLink>
      {burst > 0 ? (
        <>
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-[3px] bottom-[3px] h-[4px] rounded-b-[6px] bg-[var(--line-2)]" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-[6px] bottom-0 h-[3px] rounded-b-[6px] bg-[var(--line)]" />
        </>
      ) : null}
      {scrub.fraction !== null ? <VideoScrub item={item} fraction={scrub.fraction} /> : null}
      {playing ? <LiveClip item={item} onEnded={stop} /> : null}
      {selected ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[var(--tile-radius,6px)] shadow-[inset_0_0_0_3px_var(--coral)]"
        />
      ) : null}
      <button
        type="button"
        tabIndex={-1}
        aria-label={selected ? `Deselect ${item.name}` : `Select ${item.name}`}
        aria-pressed={selected}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(item, event);
        }}
        className={`group/sel absolute left-2 top-2 flex h-[22px] w-[22px] items-center justify-center rounded-full p-0 outline-none max-md:left-px max-md:top-px max-md:h-11 max-md:w-11 transition-opacity motion-reduce:transition-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${circleVisible ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
      >
        {/* The button is the 44 px hit box on a phone; the circle you see stays 22 px. */}
        <span
          aria-hidden="true"
          className={`flex h-[22px] w-[22px] items-center justify-center rounded-full border-[1.5px] ${
            selected
              ? "border-[var(--coral)] bg-[var(--coral)] text-white"
              : "border-white/90 bg-black/25 text-transparent group-hover/sel:bg-black/40"
          }`}
        >
          <Check
            className="h-[13px] w-[13px]"
            strokeWidth={3}
            aria-hidden="true"
          />
        </span>
      </button>
      {live || burst > 0 ? (
        <span
          data-testid={burst > 0 ? "burst-badge" : "live-badge"}
          className={`pointer-events-none absolute top-2 flex items-center gap-1 rounded-full text-[11px] font-semibold ${
            burst > 0 ? "bg-black/70 px-2 py-0.5 text-white" : "bg-white/85 py-0.5 pl-[5px] pr-2 tracking-[0.04em] text-black"
          } ${circleVisible ? "left-[36px]" : "left-2 group-hover:left-[36px]"}`}
        >
          {burst > 0 ? (
            `Burst · ${burst}`
          ) : (
            <>
              <LivePhoto size={13} aria-hidden="true" />
              LIVE
            </>
          )}
        </span>
      ) : null}
      {onToggleStar ? <FavoriteHeart item={item} starred={starred} onToggle={onToggleStar} /> : null}
      {video ? (
        <span
          className="pointer-events-none absolute bottom-2 right-2 rounded-[9px] bg-black/70 px-[7px] py-0.5 text-[11.5px] font-semibold text-white"
          data-testid="video-badge"
        >
          <span aria-hidden="true">▶</span>{" "}
          {duration !== null ? formatDuration(duration) : "Video"}
        </span>
      ) : null}
    </div>
  );
});
