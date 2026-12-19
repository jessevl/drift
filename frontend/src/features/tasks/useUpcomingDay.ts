/**
 * @file useUpcomingDay.ts
 * @description Ties the Upcoming list to the week strip: `scrollToDay` brings the first task or day section on or after a day to the middle of the stage, and while the user scrolls, `followed` is the due date of the topmost visible task, so the strip's selected day follows the list. A `?day` in the URL is scrolled to once its tasks are on screen.
 *
 * Scrolling the list by hand does not touch the URL (that would fill the browser history); choosing a day in the strip does.
 * Used by: the tasks landing (Upcoming).
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** Scroll events caused by our own jump are ignored for this long. */
const JUMP_LOCK_MS = 400;
/** A row counts as "at the top" once it ends this far below the top of the stage. */
const TOP_SLACK = 96;

/** The date an element stands for: a task row's due date, or the day of an Upcoming section (empty days too, so the strip can scroll to them). */
const dateOf = (el: HTMLElement): string => el.dataset.due ?? el.dataset.daySection ?? '';

function rowsOf(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-due], [data-day-section]')).filter((row) => dateOf(row));
}

function scrollParent(node: HTMLElement): HTMLElement | null {
  for (let el = node.parentElement; el; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return el;
  }
  return null;
}

export function useUpcomingDay(enabled: boolean, urlDay: string | undefined, listRef: RefObject<HTMLElement | null>, taskCount: number) {
  const [followed, setFollowed] = useState<string | null>(null);
  const lockedUntil = useRef(0);
  const handledDay = useRef<string | undefined>(undefined);

  const scrollToDay = useCallback(
    (iso: string): boolean => {
      const root = listRef.current;
      if (!root) return false;
      const target = rowsOf(root).find((row) => dateOf(row) >= iso);
      if (!target) return false;
      lockedUntil.current = Date.now() + JUMP_LOCK_MS;
      setFollowed(iso);
      target.scrollIntoView({ block: 'center' });
      return true;
    },
    [listRef],
  );

  useEffect(() => {
    const root = listRef.current;
    if (!enabled || !root) return;
    const scroller = scrollParent(root);
    const target: HTMLElement | Window = scroller ?? window;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (Date.now() < lockedUntil.current) return;
      const top = (scroller?.getBoundingClientRect().top ?? 0) + TOP_SLACK;
      const first = rowsOf(root).find((row) => row.getBoundingClientRect().bottom > top);
      if (first) setFollowed(dateOf(first));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    if (!urlDay) update();
    return () => {
      target.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [enabled, listRef, taskCount, urlDay]);

  // A day from the URL is scrolled to once, as soon as there are rows to scroll to.
  useEffect(() => {
    if (!enabled || !urlDay) {
      handledDay.current = undefined;
      return;
    }
    if (handledDay.current === urlDay) return;
    if (scrollToDay(urlDay)) handledDay.current = urlDay;
  }, [enabled, urlDay, taskCount, scrollToDay]);

  return { followed: enabled ? (followed ?? urlDay ?? null) : null, scrollToDay };
}
