/**
 * @file tasksUndo.test.ts
 * @description Tests the Tasks undo registry: the toast that offers a step goes when the step runs, by the toast's button or by Ctrl+Z, even when it was never attached; a tick's real step takes its announcement's turn.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@frameer/components';
import { clearTaskUndo, registerTaskUndo, replaceTaskUndo, undoLastTaskAction } from './tasksUndo';

beforeEach(() => {
  clearTaskUndo();
  useToastStore.setState({ toasts: [] });
});

describe('tasksUndo', () => {
  it('removes the toast that offers the step when Ctrl+Z runs it, and leaves other toasts', () => {
    const undo = vi.fn();
    const step = registerTaskUndo(undo);
    const store = useToastStore.getState();
    const mine = store.addToast({ type: 'success', message: '3 tasks due Mon 14 Dec', onUndo: step });
    const other = store.addToast({ type: 'success', message: 'Tagged 3 tasks' });
    expect(undoLastTaskAction()).toBe(true);
    const ids = useToastStore.getState().toasts.map((t) => t.id);
    expect(ids).not.toContain(mine);
    expect(ids).toContain(other);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('a tick written after a later action keeps its turn: Ctrl+Z undoes the later action first', () => {
    const order: string[] = [];
    const announced = registerTaskUndo(() => order.push('announced'));
    registerTaskUndo(() => order.push('moved'));
    const real = registerTaskUndo(() => order.push('completed'));
    replaceTaskUndo(announced, real);
    undoLastTaskAction();
    undoLastTaskAction();
    expect(undoLastTaskAction()).toBe(false);
    expect(order).toEqual(['moved', 'completed']);
  });
});
