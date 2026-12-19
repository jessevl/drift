/**
 * @file FocusPill.tsx
 * @description The Focus button of the Tasks bar and Home's header, a quiet secondary pill (32 px, fully round, 13/500, like the New task button beside it) with the focus drawing. The New task button is the bar's one coral primary action, so Focus is outlined in ink. Idle, it starts the timer on the task open in the side panel, else the first task due today; while a session runs or is paused it becomes a quiet coral-tinted pill with a 20 px progress ring and the time left in mono, and reopens the full-screen timer.
 * Ported from planneer@a73f6b2:frontend/src/components/pomodoro/InlineFocusTimer.tsx
 *
 * Coral marks the action, the rest is ink. The idle button keeps the name "Start focus" for assistive tech; its visible word is "Focus".
 * Used by: the stage header on Home and Tasks, the phone tools.
 */
import { drawn } from '@/items/icons/lucide';
import { phaseTotalSeconds, usePomodoroStore } from '@/stores/pomodoroStore';
import { formatClock } from './clock';
import { useStartFocus } from './useStartFocus';

const FocusIcon = drawn('focus');

const BUTTON = 'flex h-11 flex-shrink-0 md:h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:outline-none';
const RING_R = 8;
const RING_LENGTH = 2 * Math.PI * RING_R;

/** The 20 px ring of the running pill: the share of the phase that has passed. */
function ProgressRing({ progress, running }: { progress: number; running: boolean }) {
  return (
    <svg viewBox="0 0 20 20" className="h-5 w-5 -rotate-90" aria-hidden="true">
      <circle cx="10" cy="10" r={RING_R} fill="none" stroke="var(--coral-line)" strokeWidth="2.5" />
      <circle
        cx="10"
        cy="10"
        r={RING_R}
        fill="none"
        stroke="var(--coral)"
        strokeWidth="2.5"
        strokeLinecap="round"
        className={running ? '' : 'opacity-60'}
        style={{ strokeDasharray: RING_LENGTH, strokeDashoffset: RING_LENGTH * (1 - progress) }}
      />
    </svg>
  );
}

/** `flat` is the phone bar's tool: a 44 px icon like its neighbours, with the progress ring while a session runs (the time is in its name). */
export function FocusPill({ flat = false }: { flat?: boolean }) {
  const status = usePomodoroStore((s) => s.status);
  const phase = usePomodoroStore((s) => s.phase);
  const timeRemaining = usePomodoroStore((s) => s.timeRemaining);
  const total = usePomodoroStore(phaseTotalSeconds);
  const enterImmersive = usePomodoroStore((s) => s.enterImmersive);
  const start = useStartFocus();

  if (status !== 'idle') {
    const progress = total > 0 ? 1 - timeRemaining / total : 0;
    if (flat) {
      return (
        <button type="button" onClick={enterImmersive} className="fr-pt" aria-label={`Open the focus timer, ${formatClock(timeRemaining)} left`} title={formatClock(timeRemaining)}>
          <ProgressRing progress={progress} running={status === 'running'} />
        </button>
      );
    }
    return (
      <button
        type="button"
        onClick={enterImmersive}
        className={`${BUTTON} bg-[color-mix(in_srgb,var(--coral)_16%,transparent)] text-[var(--coral-ink)] hover:bg-[color-mix(in_srgb,var(--coral)_24%,transparent)]`}
        aria-label={`Open the focus timer, ${formatClock(timeRemaining)} left`}
      >
        <ProgressRing progress={progress} running={status === 'running'} />
        <span className="font-mono text-[15px] tabular-nums">{formatClock(timeRemaining)}</span>
        <span className="text-xs font-medium uppercase tracking-wider">{phase === 'work' ? 'Focusing' : 'Break'}</span>
      </button>
    );
  }

  if (flat) {
    return (
      <button type="button" onClick={start} aria-label="Start focus" title="Focus" className="fr-pt">
        <FocusIcon className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
    );
  }
  return (
    <button type="button" onClick={start} aria-label="Start focus" className={`${BUTTON} border border-[var(--line-2)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--hover)]`}>
      <FocusIcon className="h-4 w-4" aria-hidden="true" />
      Focus
    </button>
  );
}
