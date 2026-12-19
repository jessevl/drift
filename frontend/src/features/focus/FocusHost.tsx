/**
 * @file FocusHost.tsx
 * @description Mounted once in the app shell: ticks the focus timer once a second while it runs (so a session continues after leaving full screen) and shows the full-screen timer when it is open.
 * Based on planneer@a73f6b2:frontend/src/components/pomodoro/PomodoroTimer.tsx (the interval)
 *
 * Used by: the app shell.
 */
import { useEffect } from 'react';
import { usePomodoroStore } from '@/stores/pomodoroStore';
import { FocusTimer } from './FocusTimer';

export function FocusHost() {
  const running = usePomodoroStore((s) => s.status === 'running');
  const immersive = usePomodoroStore((s) => s.isImmersive);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => usePomodoroStore.getState().tick(), 1000);
    return () => clearInterval(timer);
  }, [running]);

  return immersive ? <FocusTimer /> : null;
}
