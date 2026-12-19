/**
 * @file settledCommands.test.ts
 * @description The tool row's view of the spreadsheet's command store: a state the editor reports for one step and takes back never reaches it; a settled change does, once.
 */
import type { XlsxCommandStore } from '@betteroffice/xlsx-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTLE_MS, settledCommands } from './settledCommands';

/** A frozen fake store, as the editor's is: `set` changes Redo's state and tells the listeners. */
function fakeStore() {
  const listeners = new Set<() => void>();
  let redo = { enabled: false };
  const execute = vi.fn(async () => ({ ok: true }));
  const store = Object.freeze({
    getDescriptor: () => null,
    getState: (id: string) => (id === 'redo' ? redo : { enabled: true }),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    execute,
  }) as unknown as XlsxCommandStore;
  return {
    store,
    execute,
    listeners,
    set(enabled: boolean) {
      redo = { enabled };
      for (const listener of listeners) listener();
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('settledCommands', () => {
  it('swallows a state the editor takes back within the quiet spell', () => {
    const fake = fakeStore();
    const settled = settledCommands(fake.store);
    const heard = vi.fn();
    settled.subscribe(heard);
    const before = settled.getState('redo');
    fake.set(true);
    // Read during the flip: still the state the listeners were last told.
    expect(settled.getState('redo')).toBe(before);
    fake.set(false);
    vi.advanceTimersByTime(SETTLE_MS);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(settled.getState('redo')).toEqual({ enabled: false });
  });

  it('tells a settled change once, with the new state', () => {
    const fake = fakeStore();
    const settled = settledCommands(fake.store);
    const heard = vi.fn();
    settled.subscribe(heard);
    expect(settled.getState('redo')).toEqual({ enabled: false });
    fake.set(true);
    vi.advanceTimersByTime(SETTLE_MS - 1);
    expect(heard).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(settled.getState('redo')).toEqual({ enabled: true });
  });

  it('runs commands on the store itself and lets go of it with the last listener', async () => {
    const fake = fakeStore();
    const settled = settledCommands(fake.store);
    const stop = settled.subscribe(() => undefined);
    expect(fake.listeners.size).toBe(1);
    await settled.execute('undo', null);
    expect(fake.execute).toHaveBeenCalledWith('undo', null);
    stop();
    expect(fake.listeners.size).toBe(0);
  });
});
