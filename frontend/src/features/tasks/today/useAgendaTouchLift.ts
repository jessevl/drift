/**
 * @file useAgendaTouchLift.ts
 * @description Touch drag for the agenda's timed blocks. The browser's own drag and drop does not run on a touch screen, so a long press lifts a block (like the Drive's rows) and the finger carries it: the dashed slot shows where it lands, snapped to 15 minutes, and lifting the finger sets the time. While a block is lifted the page does not scroll under the finger.
 *
 * The lift starts in a block (`lift`); the hook owns what follows on the window, so the gesture survives the block re-rendering under it.
 * Used by: AgendaTimeline.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { DEFAULT_DURATION } from '@/lib/taskTime';
import { useTasksStore } from '@/stores/tasksStore';
import { slotStart, type AgendaRange } from './agendaLayout';
import { grabOffset, setGrabOffset } from './grabOffset';

/** How long a finger rests on a block before it lifts, in milliseconds (the Drive's long press is about the same). */
export const LIFT_AFTER_MS = 450;
/** How far the finger may drift while it waits before the press is a scroll instead. */
export const LIFT_DRIFT_PX = 10;

interface Options {
  grid: RefObject<HTMLElement | null>;
  range: AgendaRange;
  /** Shows (or, with null, hides) the dashed slot. */
  showSlot: (slot: { start: number; duration: number } | null) => void;
  /** Gives the task the day and the time the slot showed. */
  schedule: (id: string, start: number) => void;
}

export function useAgendaTouchLift({ grid, range, showSlot, schedule }: Options): { liftedId: string | null; lift: (id: string, clientY: number, offsetPx: number) => void } {
  const [lifted, setLifted] = useState<{ id: string; duration: number } | null>(null);
  // The current range and callbacks, for the window listeners, which live as long as the lift and not as long as one render.
  const latest = useRef({ range, showSlot, schedule, grid });
  useEffect(() => {
    latest.current = { range, showSlot, schedule, grid };
  });

  const startAt = useCallback((clientY: number, duration: number): number => {
    const { grid: element, range: current } = latest.current;
    const top = element.current?.getBoundingClientRect().top ?? 0;
    return slotStart(clientY - top, grabOffset(), current, duration);
  }, []);

  const lift = useCallback(
    (id: string, clientY: number, offsetPx: number) => {
      const duration = useTasksStore.getState().tasksById[id]?.durationMinutes ?? DEFAULT_DURATION;
      setGrabOffset(offsetPx);
      setLifted({ id, duration });
      latest.current.showSlot({ start: startAt(clientY, duration), duration });
    },
    [startAt],
  );

  const liftedId = lifted?.id ?? null;
  const liftedDuration = lifted?.duration ?? DEFAULT_DURATION;
  useEffect(() => {
    if (liftedId === null) return undefined;
    let start: number | null = null;
    const finish = () => {
      latest.current.showSlot(null);
      setGrabOffset(0);
      setLifted(null);
    };
    const onMove = (event: PointerEvent) => {
      start = startAt(event.clientY, liftedDuration);
      latest.current.showSlot({ start, duration: liftedDuration });
    };
    const onUp = (event: PointerEvent) => {
      const at = start ?? startAt(event.clientY, liftedDuration);
      finish();
      latest.current.schedule(liftedId, at);
    };
    // Without this the browser takes the finger's movement for a scroll and cancels the gesture. React's own touch listeners are passive, so it is a native one.
    const hold = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', finish);
    document.addEventListener('touchmove', hold, { passive: false });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', finish);
      document.removeEventListener('touchmove', hold);
    };
  }, [liftedId, liftedDuration, startAt]);

  return { liftedId, lift };
}
