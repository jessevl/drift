/**
 * @file MemoryStory.tsx
 * @description The full-screen story of a memory: 22 by 3 px progress bars (white at .9 and .45), a photo every four seconds with a short cross-fade, pause on hold, hover or Space, tap and arrow keys to step, Escape to close, and the actions Open in timeline, Show on map (trips) and Hide this memory. With reduced motion nothing advances or fades by itself. The next two photos are preloaded; videos show their poster and never play.
 *
 * Used by: MemoryStoryRoute.
 */
import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  EyeOff,
  FolderPlus,
  Images,
  MapPin,
  Pause,
  Play,
  X,
} from "@/items/icons/lucide";
import { usePrefersReducedMotion } from "@frameer/hooks/useMobileDetection";
import type { MemorySummary } from "@/api/memoriesApi";
import type { Item } from "@/items/types";
import { usePhotoPlace } from "@/items/location/usePhotoPlace";
import { preloadThumbnails, useThumbUrl } from "@/items/children/useThumbUrl";
import { thumbHashDataUrl } from "@/lib/thumbhash";
import { isVideo } from "../photoFacts";
import {
  barCount,
  barState,
  captionOf,
  STORY_SECONDS,
} from "./storyModel";
import { useMemoryItems } from "./useMemoryItems";
import { useStoryPlayer } from "./useStoryPlayer";

interface MemoryStoryProps {
  memoryId: string;
  onClose: () => void;
  onOpenInTimeline: (photo: Item) => void;
  onHide: () => void;
  /** A trip: shows it on the map. */
  onShowOnMap: (memory: MemorySummary) => void;
  /** Saves the memory as an album (a smart album that follows its rules). */
  onSaveAlbum: () => void;
}

const FADE_MS = 300;

function StorySlide({ item, fade }: { item: Item; fade: boolean }) {
  const url = useThumbUrl(item, "l");
  const placeholder = thumbHashDataUrl(item.thumbHash);
  return (
    <div
      data-testid="story-slide"
      className={`absolute inset-0 flex items-center justify-center ${fade ? "story-fade-in" : ""}`}
    >
      {placeholder ? (
        <img
          src={placeholder}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl"
        />
      ) : null}
      {url ? (
        <img
          src={url}
          alt={item.name}
          draggable={false}
          className="relative h-full w-full object-contain"
        />
      ) : null}
      {isVideo(item) ? (
        <span className="absolute bottom-24 right-4 rounded-full bg-black/70 px-2.5 py-1 text-[12px] font-semibold text-white">
          Video
        </span>
      ) : null}
    </div>
  );
}

const pill =
  "inline-flex h-10 items-center gap-2 rounded-full border-0 px-4 text-[13.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-white";

export function MemoryStory({
  memoryId,
  onClose,
  onOpenInTimeline,
  onHide,
  onShowOnMap,
  onSaveAlbum,
}: MemoryStoryProps) {
  const reducedMotion = usePrefersReducedMotion();
  const { memory, items, loading, failed, loadMore } = useMemoryItems(memoryId);
  const player = useStoryPlayer({ count: items.length, reducedMotion });
  const { index } = player;
  const item = items[index];
  // meta.place holds ids; the label in the viewer's language comes from the server, once per photo.
  const place = usePhotoPlace(item);

  // The photo that was up stays underneath for the length of the cross-fade.
  const [leaving, setLeaving] = useState<Item | null>(null);
  const shown = useRef<Item | null>(null);
  useEffect(() => {
    const before = shown.current;
    shown.current = item ?? null;
    if (!before || !item || before.id === item.id || reducedMotion) return;
    setLeaving(before);
    const timer = setTimeout(() => setLeaving(null), FADE_MS);
    return () => clearTimeout(timer);
  }, [item, reducedMotion]);

  useEffect(() => {
    preloadThumbnails(items.slice(index + 1, index + 3), "l");
    if (items.length - index <= 5) loadMore();
  }, [items, index, loadMore]);

  // Keys: arrows step, Space pauses, Escape closes.
  const { next, previous, toggle, setHolding } = player;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight") next();
      else if (event.key === "ArrowLeft") previous();
      else if (
        event.key === " " &&
        !(event.target instanceof HTMLButtonElement)
      ) {
        event.preventDefault();
        toggle();
      } else return;
      event.stopPropagation();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, next, previous, toggle]);

  // The dialog takes focus so the first key press goes to it, and gives it back on close.
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    dialog.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  // A press-and-hold pauses; releasing a long hold must not also count as a tap.
  const pressedAt = useRef(0);
  const tap = (step: () => void) => () => {
    if (Date.now() - pressedAt.current > 250) return;
    step();
  };
  const hold = {
    onPointerDown: () => {
      pressedAt.current = Date.now();
      setHolding(true);
    },
    onPointerUp: () => setHolding(false),
    onPointerCancel: () => setHolding(false),
  };

  // Hovering the controls pauses too, so an action can be reached before the story moves on.
  const hover = {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse") setHolding(true);
    },
    onPointerLeave: () => setHolding(false),
  };

  const bars = barCount(items.length);
  const title = memory ? `${memory.kicker}, ${memory.title}` : "Memory";

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      data-testid="memory-story"
      className="fixed inset-0 z-[70] flex flex-col bg-black text-white outline-none"
    >
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {leaving ? <StorySlide key={`out-${leaving.id}`} item={leaving} fade={false} /> : null}
        {item ? (
          <StorySlide key={item.id} item={item} fade={leaving !== null} />
        ) : null}
        {loading ? (
          <p role="status" className="absolute inset-0 m-0 flex items-center justify-center text-[14px] text-white/80">
            Opening memory…
          </p>
        ) : null}
        {failed || (!loading && !item) ? (
          <p role="alert" className="absolute inset-0 m-0 flex items-center justify-center text-[14px] text-white/90">
            This memory has no photos to show.
          </p>
        ) : null}

        {/* Tap zones: the left third goes back, the rest goes forward (the visible buttons below are the keyboard way). */}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={tap(previous)}
          {...hold}
          className="absolute inset-y-0 left-0 w-1/3 cursor-w-resize border-0 bg-transparent p-0"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={tap(next)}
          {...hold}
          className="absolute inset-y-0 right-0 w-2/3 cursor-e-resize border-0 bg-transparent p-0"
        />

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-3 bg-gradient-to-b from-black/70 to-transparent p-3 pb-10">
          <div className="min-w-0 flex-1">
            <div aria-hidden="true" className="flex gap-[3px]" data-testid="story-bars">
              {Array.from({ length: bars }, (_, bar) => {
                const state = barState(bar, bars, items.length, index);
                return (
                  <span
                    key={bar}
                    data-state={state}
                    className="relative h-[3px] w-[22px] overflow-hidden rounded-sm bg-white/45"
                  >
                    {state !== "ahead" ? (
                      <span
                        key={state === "current" ? index : "done"}
                        className={`absolute inset-y-0 left-0 w-full rounded-sm bg-white/90 ${
                          state === "current" && !reducedMotion ? "story-bar-run" : ""
                        }`}
                        style={
                          state === "current" && !reducedMotion
                            ? {
                                animationDuration: `${STORY_SECONDS}s`,
                                animationPlayState: player.paused ? "paused" : "running",
                              }
                            : undefined
                        }
                      />
                    ) : null}
                  </span>
                );
              })}
            </div>
            <p className="m-0 mt-3 truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-white/85">
              {memory?.kicker ?? ""}
            </p>
            <h1 className="m-0 truncate text-[20px] font-semibold">{memory?.title ?? ""}</h1>
            <p className="m-0 mt-0.5 truncate text-[13px] text-white/85">{item ? captionOf(item, place?.label) : ""}</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            {...hover}
            className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border-0 bg-white/15 p-0 text-white outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p aria-live="polite" className="sr-only">
          {item ? `Photo ${index + 1} of ${memory?.itemCount ?? items.length}` : ""}
        </p>
        <button
          type="button"
          aria-label="Previous photo"
          onClick={previous}
          disabled={index === 0}
          {...hover}
          className="absolute left-3 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border-0 bg-white/15 p-0 text-white outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-30 md:flex"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Next photo"
          onClick={next}
          disabled={index >= items.length - 1}
          {...hover}
          className="absolute right-3 top-1/2 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border-0 bg-white/15 p-0 text-white outline-none hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-30 md:flex"
        >
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div {...hover} className="flex flex-wrap items-center justify-center gap-2 bg-black p-3">
        <button
          type="button"
          onClick={() => item && onOpenInTimeline(item)}
          disabled={!item}
          className={`${pill} bg-white text-black hover:bg-white/90 disabled:opacity-50`}
        >
          <Images className="h-4 w-4" aria-hidden="true" />
          Open in timeline
        </button>
        {memory?.kind === "trip" ? (
          <button type="button" onClick={() => onShowOnMap(memory)} className={`${pill} bg-white/15 text-white hover:bg-white/25`}>
            <MapPin className="h-4 w-4" aria-hidden="true" />
            Show on map
          </button>
        ) : null}
        <button
          type="button"
          onClick={onSaveAlbum}
          className={`${pill} bg-white/15 text-white hover:bg-white/25`}
        >
          <FolderPlus className="h-4 w-4" aria-hidden="true" />
          Add to album
        </button>
        <button
          type="button"
          onClick={onHide}
          className={`${pill} bg-white/15 text-white hover:bg-white/25`}
        >
          <EyeOff className="h-4 w-4" aria-hidden="true" />
          Hide this memory
        </button>
        {!reducedMotion ? (
          <button
            type="button"
            onClick={toggle}
            aria-label={player.toggled ? "Play" : "Pause"}
            className={`${pill} bg-white/15 px-3 text-white hover:bg-white/25`}
          >
            {player.toggled ? (
              <Play className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Pause className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>
    </div>
  );
}
