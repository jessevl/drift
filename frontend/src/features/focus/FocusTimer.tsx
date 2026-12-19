/**
 * @file FocusTimer.tsx
 * @description The full-screen focus screen: a dark scene with a breathing glow and, on wide screens, the Focus Cabin filling the left two thirds with everything else in the right third, the timer ring (the time left and "of N minutes"), the task in focus with its subtasks as chips you can tick, "Mark done", Pause / Resume and "+5 min", and "Next up" at the bottom left. Space starts and pauses, Esc leaves (the timer keeps running and the bar shows its ring). During a break the task gives way to the phase and "Skip break". The board's sound selector is not built: Drift has no sound.
 * Ported from planneer@a73f6b2:frontend/src/components/pomodoro/PomodoroTimer.tsx
 *
 * The ticking itself lives in `FocusHost`, so a session continues after leaving full screen. The scene is dark in both themes (`focus.css`).
 * Used by: FocusHost.
 */
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Check, Pause, Play } from '@/items/icons/lucide';
import { formatMinutes } from '@/lib/taskTime';
import { getTodayISO } from '@/lib/dateUtils';
import { useDueTasks } from '@/stores/dueTasks';
import { phaseTotalSeconds, usePomodoroStore, type TimerPhase } from '@/stores/pomodoroStore';
import { useTasksStore } from '@/stores/tasksStore';
import { formatClock } from './clock';
import { FocusBar } from './FocusBar';
import { FocusCabin } from '@/items/pictures/LazyPictures';
import { nextUpAfter, nextUpMeta } from './nextUp';

const PHASE_LABEL: Record<TimerPhase, string> = { work: 'Focus time', break: 'Short break', longBreak: 'Long break' };
const RADIUS = 170;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const OUTLINE = 'flex h-12 items-center justify-center rounded-full border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--active)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

export function FocusTimer() {
  const status = usePomodoroStore((s) => s.status);
  const phase = usePomodoroStore((s) => s.phase);
  const timeRemaining = usePomodoroStore((s) => s.timeRemaining);
  const total = usePomodoroStore(phaseTotalSeconds);
  const focusTaskId = usePomodoroStore((s) => s.focusTaskId);
  const { startTimer, pauseTimer, resumeTimer, skipPhase, extendTimer, exitImmersive, setFocusTask, clearFocusTask } = usePomodoroStore.getState();
  const focusTask = useTasksStore((s) => (focusTaskId ? s.tasksById[focusTaskId] : undefined));
  const due = useDueTasks();
  const today = getTodayISO();

  const toggleRun = () => (status === 'running' ? pauseTimer() : status === 'paused' ? resumeTimer() : startTimer());

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') exitImmersive();
      else if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        const { status: now } = usePomodoroStore.getState();
        if (now === 'running') pauseTimer();
        else if (now === 'paused') resumeTimer();
        else startTimer();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [exitImmersive, pauseTimer, resumeTimer, startTimer]);

  const working = phase === 'work';
  // A task that is done or gone is no longer the one in focus.
  const current = working && focusTask && !focusTask.completed ? focusTask : undefined;
  const next = nextUpAfter(due, current?.id ?? null);
  const progress = total > 0 ? 1 - timeRemaining / total : 0;
  const subtasks = current?.subtasks ?? [];

  // Done moves on to the next task that is due, if there is one.
  const markDone = () => {
    if (!current) return;
    useTasksStore.getState().toggleComplete(current.id);
    const following = nextUpAfter(due, current.id);
    if (following) setFocusTask(following.id, following.title);
    else clearFocusTask();
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Focus timer" className="focus-screen dark fixed inset-0 z-[145] overflow-y-auto">
      <div className="focus-glow pointer-events-none absolute left-1/2 top-[300px] xl:left-[83.333%] -ml-[380px] -mt-[380px] h-[760px] w-[760px] rounded-full" aria-hidden="true" />
      <FocusBar />
      {/* The Focus Cabin: a window seat on a rainy night, its candle burning down with the time left. On wide screens it fills the left two thirds, fading into the dark toward the timer, which takes the right third. */}
      <FocusCabin left={total > 0 ? timeRemaining / total : 1} onBreak={!working} className="focus-cabin pointer-events-none absolute inset-y-0 left-0 hidden w-2/3 xl:block" />

      <div className="relative flex min-h-full flex-col items-center px-6 pb-40 pt-24 sm:pt-[110px] xl:ml-[66.666%] xl:w-1/3 xl:justify-center xl:pb-36 xl:pt-20">
        <div className="relative h-[min(380px,72vw)] w-[min(380px,72vw)] xl:h-[min(320px,24vw)] xl:w-[min(320px,24vw)]">
          <svg className="h-full w-full" viewBox="0 0 380 380" aria-hidden="true">
            <circle cx="190" cy="190" r={RADIUS} fill="none" stroke="var(--active)" strokeWidth="10" />
            <circle
              cx="190"
              cy="190"
              r={RADIUS}
              fill="none"
              stroke="var(--coral)"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={CIRCUMFERENCE * (1 - progress)}
              transform="rotate(-90 190 190)"
              style={{ transition: 'stroke-dashoffset var(--dur-gentle) var(--ease-out)' }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5">
            <span role="timer" aria-label={`${formatClock(timeRemaining)} left`} className="text-[clamp(48px,20vw,84px)] font-semibold leading-none tracking-[-0.04em] tabular-nums">
              {formatClock(timeRemaining)}
            </span>
            <span className="text-sm text-[var(--ink-2)]">of {Math.round(total / 60)} minutes</span>
          </div>
        </div>

        <div className="relative mt-7 flex w-full max-w-[640px] flex-col items-center gap-4">
          <h1 data-testid="focus-task" className="text-center text-[clamp(22px,5vw,30px)] font-[650] leading-tight tracking-[-0.02em]">
            {working ? (current ? current.title : 'Focus time') : PHASE_LABEL[phase]}
          </h1>
          {current && subtasks.length > 0 ? (
            <ul aria-label="Subtasks" className="flex flex-wrap justify-center gap-2.5">
              {subtasks.map((subtask) => (
                <li key={subtask.id}>
                  <button
                    type="button"
                    aria-pressed={subtask.completed}
                    onClick={() => useTasksStore.getState().toggleSubtask(current.id, subtask.id)}
                    className={`inline-flex h-[34px] items-center gap-2 rounded-full px-3.5 text-[13.5px] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${
                      subtask.completed ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)] line-through' : 'bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] text-[var(--ink)]'
                    }`}
                  >
                    <span className={`h-3.5 w-3.5 flex-shrink-0 rounded-[4px] ${subtask.completed ? 'bg-[var(--coral)]' : 'border-[1.6px] border-[var(--ink-3)]'}`} aria-hidden="true" />
                    {subtask.title}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-2.5 flex items-center gap-2.5">
            {current ? (
              <button type="button" onClick={markDone} className="flex h-12 items-center gap-2 rounded-full bg-[var(--ink)] px-[22px] text-[15px] font-[650] text-[var(--focus-bg)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:outline-none">
                <Check className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
                Mark done
              </button>
            ) : !working ? (
              <button type="button" onClick={skipPhase} className="flex h-12 items-center gap-2 rounded-full bg-[var(--ink)] px-[22px] text-[15px] font-[650] text-[var(--focus-bg)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:outline-none">
                Skip break
              </button>
            ) : null}
            <button type="button" onClick={toggleRun} aria-label={status === 'running' ? 'Pause' : status === 'paused' ? 'Resume' : 'Start'} className={`${OUTLINE} w-12`}>
              {status === 'running' ? <Pause className="h-4 w-4 fill-current" strokeWidth={0} aria-hidden="true" /> : <Play className="h-4 w-4 fill-current" strokeWidth={0} aria-hidden="true" />}
            </button>
            <button type="button" onClick={() => extendTimer(5)} className={`${OUTLINE} px-[18px] text-sm font-semibold`}>
              +5 min
            </button>
          </div>
        </div>

        {next ? (
          <section aria-label="Next up" className="mt-10 flex w-full max-w-[330px] flex-col gap-1.5 rounded-[18px] border border-[var(--active)] bg-[color-mix(in_srgb,var(--ink)_5%,transparent)] px-4 py-3.5 sm:absolute sm:bottom-7 sm:left-8 sm:mt-0">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Next up</h2>
            <button
              type="button"
              onClick={() => setFocusTask(next.id, next.title)}
              aria-label={`Focus on ${next.title}`}
              className="rounded-md text-left text-[14.5px] font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
            >
              {next.title}
            </button>
            <p className="text-[12.5px] text-[var(--ink-2)]">{nextUpMeta(next, today, formatMinutes)}</p>
          </section>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
