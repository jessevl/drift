/**
 * @file FocusBar.tsx
 * @description The top line of the full-screen focus screen: the Drift mark, "Focus · <list> · session 2 of 4" in muted ink, "End session" (stops and resets the timer) and "Exit" with its Esc key (only leaves; the session keeps running and the pill in the bar shows the time). The board's "Notifications held until ..." is not built: Drift has no notification pausing.
 *
 * Used by: FocusTimer.
 */
import { baseName } from '@/items/registry';
import { useItemsStore } from '@/stores/itemsStore';
import { usePomodoroStore } from '@/stores/pomodoroStore';
import { useTasksStore } from '@/stores/tasksStore';

const GHOST = 'flex h-[34px] items-center gap-2 rounded-full border border-[var(--line-2)] px-3.5 text-[13px] font-semibold text-[var(--ink)] hover:bg-[var(--active)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

export function FocusBar() {
  const phase = usePomodoroStore((s) => s.phase);
  const sessionsCompleted = usePomodoroStore((s) => s.sessionsCompleted);
  const perCycle = usePomodoroStore((s) => s.settings.sessionsBeforeLongBreak);
  const focusTaskId = usePomodoroStore((s) => s.focusTaskId);
  const listName = useItemsStore((s) => {
    const task = focusTaskId ? useTasksStore.getState().tasksById[focusTaskId] : undefined;
    const list = task ? s.byId[task.list] : undefined;
    return list ? baseName(list) : '';
  });
  const { resetTimer, exitImmersive } = usePomodoroStore.getState();
  const where = phase === 'work' ? `session ${sessionsCompleted + 1} of ${perCycle}` : phase === 'break' ? 'short break' : 'long break';
  const endSession = () => {
    resetTimer();
    exitImmersive();
  };

  return (
    <div role="toolbar" aria-label="Focus session" className="absolute inset-x-5 top-5 z-10 flex items-center gap-3 sm:inset-x-8 sm:top-7" style={{ top: 'calc(env(safe-area-inset-top) + 1.75rem)' }}>
      <span className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-[9px] bg-[var(--coral)]" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.6" strokeLinecap="round">
          <path d="M9 5h2.5a7 7 0 0 1 0 14H9" />
          <path d="M4 12h6" />
        </svg>
      </span>
      <span className="min-w-0 truncate text-sm text-[var(--ink-2)]">{['Focus', listName, where].filter(Boolean).join(' · ')}</span>
      <span className="flex-1" />
      <button type="button" onClick={endSession} className={GHOST}>
        End session
      </button>
      <button type="button" onClick={exitImmersive} aria-label="Exit focus" className={GHOST}>
        Exit
        {/* The key name is drawn by CSS so the button's visible text stays "Exit", which its label "Exit focus" contains. */}
        <kbd data-key="Esc" aria-hidden="true" className="hidden font-mono text-[11px] font-normal text-[var(--ink-2)] after:content-[attr(data-key)] sm:inline" />
      </button>
    </div>
  );
}
