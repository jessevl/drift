/**
 * @file useStoryPlayer.ts
 * @description The story's clock: which photo is up, advancing every four seconds, paused by a hold, a hover or Space, resuming with the time that was left. With reduced motion nothing advances by itself (next and previous only).
 * Used by: MemoryStory.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { STORY_SECONDS } from "./storyModel";

interface PlayerOptions {
  /** Photos in the story; 0 while loading. */
  count: number;
  reducedMotion: boolean;
  /** Milliseconds a photo stays up. */
  interval?: number;
}

export interface StoryPlayer {
  index: number;
  /** Nothing advances right now (held, hovered, toggled, reduced motion, finished, or still loading). */
  paused: boolean;
  /** The person pressed Space (or the pause button); separate from holding and hovering. */
  toggled: boolean;
  next: () => void;
  previous: () => void;
  toggle: () => void;
  /** A press-and-hold or a hover pauses while it lasts. */
  setHolding: (holding: boolean) => void;
  /** Jumps to a photo (the arrow keys and bars use next and previous). */
  goTo: (index: number) => void;
}

export function useStoryPlayer({
  count,
  reducedMotion,
  interval = STORY_SECONDS * 1000,
}: PlayerOptions): StoryPlayer {
  const [index, setIndex] = useState(0);
  const [toggled, setToggled] = useState(false);
  const [holding, setHolding] = useState(false);
  const atEnd = count > 0 && index >= count - 1;
  const running = count > 0 && !reducedMotion && !toggled && !holding && !atEnd;

  // Time left on the current photo; a pause keeps it, a new photo resets it.
  const left = useRef(interval);
  useEffect(() => {
    left.current = interval;
  }, [index, interval]);

  useEffect(() => {
    if (!running) return;
    const startedAt = Date.now();
    const timer = setTimeout(
      () => setIndex((i) => Math.min(i + 1, count - 1)),
      left.current,
    );
    return () => {
      clearTimeout(timer);
      left.current = Math.max(0, left.current - (Date.now() - startedAt));
    };
  }, [running, index, count]);

  const next = useCallback(
    () => setIndex((i) => Math.min(i + 1, Math.max(0, count - 1))),
    [count],
  );
  const previous = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const toggle = useCallback(() => setToggled((t) => !t), []);
  const goTo = useCallback(
    (i: number) => setIndex(Math.max(0, Math.min(i, Math.max(0, count - 1)))),
    [count],
  );

  return {
    index,
    paused: !running,
    toggled,
    next,
    previous,
    toggle,
    setHolding,
    goTo,
  };
}
