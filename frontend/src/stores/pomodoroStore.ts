/**
 * @file pomodoroStore.ts
 * @description The focus timer's state: running, paused or idle, the phase (work, break, long break), the time left, the task in focus and the timer settings. Only the settings are kept on this device; sessions are never recorded.
 * Ported from planneer@a73f6b2:frontend/src/stores/pomodoroStore.ts
 *
 * Merged in from `types/pomodoro.ts` (the porting map's `features/focus/` placement would make the settings feature import
 * another feature, which AGENTS.md forbids; the store lives in `src/stores`). The old `@app` tags, the unused selectors and
 * `skipHydration` are gone; the storage key is new (`drift-pomodoro`).
 * Used by: the focus timer, the Start focus pill, Settings (Focus timer).
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';

export interface PomodoroSettings {
  /** Work session in minutes. */
  workDuration: number;
  /** Short break in minutes. */
  breakDuration: number;
  /** Long break in minutes. */
  longBreakDuration: number;
  /** Work sessions before a long break. */
  sessionsBeforeLongBreak: number;
  autoStartBreaks: boolean;
  autoStartWork: boolean;
}

export type TimerStatus = 'idle' | 'running' | 'paused';
export type TimerPhase = 'work' | 'break' | 'longBreak';

interface PomodoroState {
  status: TimerStatus;
  phase: TimerPhase;
  /** Seconds left in the phase. */
  timeRemaining: number;
  /** Seconds added to the phase with "+5 min"; the ring and "of N minutes" count them. Back to 0 whenever a phase starts. */
  extraSeconds: number;
  /** Work sessions finished in the current cycle. */
  sessionsCompleted: number;
  focusTaskId: string | null;
  focusTaskTitle: string | null;
  /** The full-screen timer is showing. */
  isImmersive: boolean;
  settings: PomodoroSettings;

  startTimer: () => void;
  pauseTimer: () => void;
  resumeTimer: () => void;
  /** Adds minutes to the running phase. */
  extendTimer: (minutes: number) => void;
  resetTimer: () => void;
  skipPhase: () => void;
  /** Called every second while running. */
  tick: () => void;
  setFocusTask: (taskId: string | null, taskTitle: string | null) => void;
  clearFocusTask: () => void;
  enterImmersive: () => void;
  exitImmersive: () => void;
  updateSettings: (settings: Partial<PomodoroSettings>) => void;
}

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  workDuration: 25,
  breakDuration: 5,
  longBreakDuration: 15,
  sessionsBeforeLongBreak: 4,
  autoStartBreaks: false,
  autoStartWork: false,
};

/** Seconds a phase lasts with the given settings. */
export function phaseSeconds(phase: TimerPhase, settings: PomodoroSettings): number {
  const minutes = phase === 'work' ? settings.workDuration : phase === 'break' ? settings.breakDuration : settings.longBreakDuration;
  return minutes * 60;
}

/** Seconds the phase lasts now: its length plus what "+5 min" added. The ring and "of N minutes" are measured against it. */
export function phaseTotalSeconds(state: Pick<PomodoroState, 'phase' | 'settings' | 'extraSeconds'>): number {
  return phaseSeconds(state.phase, state.settings) + state.extraSeconds;
}

/** The phase after a finished work session: a long break every `sessionsBeforeLongBreak` sessions. */
function afterWork(sessionsCompleted: number, settings: PomodoroSettings): { phase: TimerPhase; sessionsCompleted: number } {
  const done = sessionsCompleted + 1;
  const longBreak = done >= settings.sessionsBeforeLongBreak;
  return { phase: longBreak ? 'longBreak' : 'break', sessionsCompleted: longBreak ? 0 : done };
}

export const usePomodoroStore = create<PomodoroState>()(
  devtools(
    persist(
      (set, get) => ({
        status: 'idle',
        phase: 'work',
        timeRemaining: DEFAULT_POMODORO_SETTINGS.workDuration * 60,
        extraSeconds: 0,
        sessionsCompleted: 0,
        focusTaskId: null,
        focusTaskTitle: null,
        isImmersive: false,
        settings: DEFAULT_POMODORO_SETTINGS,

        startTimer: () => {
          const { status, phase, settings } = get();
          if (status === 'running') return;
          if (status === 'idle') set({ timeRemaining: phaseSeconds(phase, settings), extraSeconds: 0 });
          set({ status: 'running', isImmersive: true }, false, 'startTimer');
        },
        pauseTimer: () => set({ status: 'paused' }, false, 'pauseTimer'),
        resumeTimer: () => {
          if (get().status === 'paused') set({ status: 'running' }, false, 'resumeTimer');
        },
        extendTimer: (minutes) => set((s) => ({ timeRemaining: s.timeRemaining + minutes * 60, extraSeconds: s.extraSeconds + minutes * 60 }), false, 'extendTimer'),
        resetTimer: () => {
          const { settings } = get();
          set({ status: 'idle', phase: 'work', timeRemaining: settings.workDuration * 60, extraSeconds: 0, sessionsCompleted: 0 }, false, 'resetTimer');
        },
        skipPhase: () => {
          const { phase, sessionsCompleted, settings } = get();
          if (phase === 'work') {
            const next = afterWork(sessionsCompleted, settings);
            set({ ...next, timeRemaining: phaseSeconds(next.phase, settings), extraSeconds: 0, status: settings.autoStartBreaks ? 'running' : 'idle' }, false, 'skipPhase/toBreak');
          } else {
            set({ phase: 'work', timeRemaining: settings.workDuration * 60, extraSeconds: 0, status: settings.autoStartWork ? 'running' : 'idle' }, false, 'skipPhase/toWork');
          }
        },
        tick: () => {
          const { status, timeRemaining, phase, sessionsCompleted, settings } = get();
          if (status !== 'running') return;
          if (timeRemaining > 1) {
            set({ timeRemaining: timeRemaining - 1 }, false, 'tick');
            return;
          }
          if (phase === 'work') {
            const next = afterWork(sessionsCompleted, settings);
            set({ ...next, timeRemaining: phaseSeconds(next.phase, settings), extraSeconds: 0, status: settings.autoStartBreaks ? 'running' : 'paused' }, false, 'tick/workComplete');
          } else {
            set({ phase: 'work', timeRemaining: settings.workDuration * 60, extraSeconds: 0, status: settings.autoStartWork ? 'running' : 'paused' }, false, 'tick/breakComplete');
          }
        },

        setFocusTask: (focusTaskId, focusTaskTitle) => set({ focusTaskId, focusTaskTitle }, false, 'setFocusTask'),
        clearFocusTask: () => set({ focusTaskId: null, focusTaskTitle: null }, false, 'clearFocusTask'),
        enterImmersive: () => set({ isImmersive: true }, false, 'enterImmersive'),
        exitImmersive: () => set({ isImmersive: false }, false, 'exitImmersive'),

        updateSettings: (changes) => {
          const { settings, status, phase } = get();
          const updated = { ...settings, ...changes };
          // While idle the clock shows the new length at once.
          set(status === 'idle' ? { settings: updated, timeRemaining: phaseSeconds(phase, updated) } : { settings: updated }, false, 'updateSettings');
        },
      }),
      {
        name: 'drift-pomodoro',
        version: 1,
        partialize: (state) => ({ settings: state.settings }),
        // The clock starts at the saved work length, not the default one.
        merge: (persisted, current) => {
          const saved = (persisted as { settings?: Partial<PomodoroSettings> } | undefined)?.settings;
          const settings = { ...current.settings, ...saved };
          return { ...current, settings, timeRemaining: settings.workDuration * 60 };
        },
      },
    ),
    { name: 'PomodoroStore' },
  ),
);
