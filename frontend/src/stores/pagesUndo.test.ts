/**
 * @file pagesUndo.test.ts
 * @description Tests the Pages undo registry: latest first, each step once, shared by toast and shortcut.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@frameer/components';
import { clearPageUndo, registerPageUndo, undoLastPageAction } from './pagesUndo';

beforeEach(() => clearPageUndo());

describe('pagesUndo', () => {
  it('undoes the latest step first, once', () => {
    const first = vi.fn();
    const second = vi.fn();
    registerPageUndo(first);
    registerPageUndo(second);
    expect(undoLastPageAction()).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(undoLastPageAction()).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    expect(undoLastPageAction()).toBe(false);
  });
  it('leaves the stack when the toast runs the step', () => {
    const undo = vi.fn();
    const step = registerPageUndo(undo);
    step();
    step();
    expect(undo).toHaveBeenCalledTimes(1);
    expect(undoLastPageAction()).toBe(false);
  });
  it('removes the toast that offered the step at once, whoever runs it, and a second run does nothing', () => {
    const undo = vi.fn();
    const step = registerPageUndo(undo);
    const id = useToastStore.getState().addToast({ type: 'success', message: 'Moved', onUndo: step });
    expect(useToastStore.getState().toasts.some((t) => t.id === id)).toBe(true);
    expect(undoLastPageAction()).toBe(true);
    expect(useToastStore.getState().toasts.some((t) => t.id === id)).toBe(false);
    step();
    expect(undo).toHaveBeenCalledTimes(1);
  });
});
