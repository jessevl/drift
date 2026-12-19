/**
 * @file useSpringTimer.ts
 * @description A one-shot rest timer for spring-loaded folders: `arm()` starts it (and is a no-op while it already runs, so the repeated `dragover` events do not restart it), `cancel()` stops it, and `armed` says whether it is counting, so the target can show "Opening…".
 * Used by: useDropTarget.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export function useSpringTimer(ms: number, onFire: (() => void) | undefined): { armed: boolean; arm: () => void; cancel: () => void } {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fire = useRef(onFire);
  useEffect(() => {
    fire.current = onFire;
  }, [onFire]);
  const [armed, setArmed] = useState(false);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setArmed(false);
  }, []);

  const arm = useCallback(() => {
    if (timer.current || !fire.current) return;
    setArmed(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setArmed(false);
      fire.current?.();
    }, ms);
  }, [ms]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return { armed, arm, cancel };
}
