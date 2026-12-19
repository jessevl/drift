/**
 * @file pomodoroStore.test.ts
 * @description Tests the focus timer: starting and the clock, a finished work session going to a break and a long break after the fourth, skipping, auto-start, pausing, and changing the lengths while idle.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_POMODORO_SETTINGS, phaseSeconds, phaseTotalSeconds, usePomodoroStore } from './pomodoroStore';

const store = () => usePomodoroStore.getState();

beforeEach(() => {
  usePomodoroStore.setState({ settings: DEFAULT_POMODORO_SETTINGS });
  store().resetTimer();
  store().exitImmersive();
  store().clearFocusTask();
});

function finishPhase() {
  const left = store().timeRemaining;
  for (let i = 0; i < left; i += 1) store().tick();
}

describe('pomodoroStore', () => {
  it('starts at the work length, runs and opens the full-screen timer', () => {
    expect(store().timeRemaining).toBe(25 * 60);
    store().startTimer();
    expect(store()).toMatchObject({ status: 'running', isImmersive: true });
    store().tick();
    expect(store().timeRemaining).toBe(25 * 60 - 1);
  });

  it('does not tick while paused or idle, and resumes where it stopped', () => {
    store().tick();
    expect(store().timeRemaining).toBe(25 * 60);
    store().startTimer();
    store().tick();
    store().pauseTimer();
    store().tick();
    expect(store().timeRemaining).toBe(25 * 60 - 1);
    store().resumeTimer();
    expect(store().status).toBe('running');
  });

  it('goes from a finished work session to a short break and pauses there', () => {
    store().startTimer();
    finishPhase();
    expect(store()).toMatchObject({ phase: 'break', status: 'paused', sessionsCompleted: 1, timeRemaining: 5 * 60 });
  });

  it('takes a long break after the configured number of sessions, then starts counting again', () => {
    store().updateSettings({ sessionsBeforeLongBreak: 2 });
    store().startTimer();
    finishPhase(); // work 1 -> break
    store().skipPhase(); // break -> work
    store().startTimer();
    finishPhase(); // work 2 -> long break
    expect(store()).toMatchObject({ phase: 'longBreak', sessionsCompleted: 0, timeRemaining: 15 * 60 });
  });

  it('starts the next phase by itself when the settings ask for it', () => {
    store().updateSettings({ autoStartBreaks: true, autoStartWork: true });
    store().startTimer();
    finishPhase();
    expect(store()).toMatchObject({ phase: 'break', status: 'running' });
    finishPhase();
    expect(store()).toMatchObject({ phase: 'work', status: 'running' });
  });

  it('skips a phase and resets the cycle', () => {
    store().skipPhase();
    expect(store()).toMatchObject({ phase: 'break', status: 'idle', sessionsCompleted: 1 });
    store().skipPhase();
    expect(store().phase).toBe('work');
    store().resetTimer();
    expect(store()).toMatchObject({ phase: 'work', sessionsCompleted: 0, timeRemaining: 25 * 60 });
  });

  it('shows a new length at once while idle, and keeps the running clock otherwise', () => {
    store().updateSettings({ workDuration: 30 });
    expect(store().timeRemaining).toBe(30 * 60);
    store().startTimer();
    store().updateSettings({ workDuration: 10 });
    expect(store().timeRemaining).toBe(30 * 60);
    expect(phaseSeconds('work', store().settings)).toBe(10 * 60);
  });

  it('remembers the task in focus until it is cleared', () => {
    store().setFocusTask('t1', 'Call plumber');
    expect(store()).toMatchObject({ focusTaskId: 't1', focusTaskTitle: 'Call plumber' });
    store().clearFocusTask();
    expect(store().focusTaskId).toBeNull();
  });

  it('adds minutes to the running phase and counts them in its length until the phase ends', () => {
    store().startTimer();
    store().tick();
    store().extendTimer(5);
    expect(store().timeRemaining).toBe(25 * 60 - 1 + 5 * 60);
    expect(phaseTotalSeconds(store())).toBe(30 * 60);
    store().extendTimer(5);
    expect(phaseTotalSeconds(store())).toBe(35 * 60);
    finishPhase();
    expect(store()).toMatchObject({ phase: 'break', extraSeconds: 0 });
    expect(phaseTotalSeconds(store())).toBe(5 * 60);
  });

  it('drops the extra minutes on reset and skip', () => {
    store().startTimer();
    store().extendTimer(5);
    store().resetTimer();
    expect(store().extraSeconds).toBe(0);
    store().startTimer();
    store().extendTimer(5);
    store().skipPhase();
    expect(store().extraSeconds).toBe(0);
  });
});
