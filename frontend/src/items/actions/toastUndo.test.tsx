/**
 * @file toastUndo.test.tsx
 * @description The toast-undo registry: ⌘Z runs the newest showing undo, never from an editable, never after the toast is gone.
 */
import { renderHook } from '@testing-library/react';
import { useToastStore } from '@frameer/components';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addUndoToast, undoLatest, useUndoShortcut } from './toastUndo';

function press(target: Element | Window = window, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true, ...init });
  (target as EventTarget).dispatchEvent(event);
  return event;
}

describe('toast undo', () => {
  beforeEach(() => useToastStore.getState().clearAll());

  it('runs the newest undo once and removes its toast', () => {
    const first = vi.fn();
    const second = vi.fn();
    addUndoToast({ message: 'a', undo: first });
    addUndoToast({ message: 'b', undo: second });
    expect(undoLatest()).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(undoLatest()).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    expect(undoLatest()).toBe(false);
  });

  it('drops the toast once its undo has run elsewhere, and a second Undo does nothing', () => {
    const undo = vi.fn();
    const id = addUndoToast({ message: 'a', undo });
    const onUndo = useToastStore.getState().toasts.find((t) => t.id === id)?.onUndo;
    onUndo?.();
    expect(useToastStore.getState().toasts).toHaveLength(0);
    onUndo?.();
    expect(undoLatest()).toBe(false);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('skips a toast that has gone', () => {
    const undo = vi.fn();
    const id = addUndoToast({ message: 'a', undo });
    useToastStore.getState().removeToast(id);
    expect(undoLatest()).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });

  it('answers Ctrl+Z, not from a text field or contenteditable', () => {
    const undo = vi.fn();
    renderHook(() => useUndoShortcut());
    const input = document.body.appendChild(document.createElement('input'));
    const editable = document.body.appendChild(document.createElement('div'));
    editable.setAttribute('contenteditable', 'true');
    addUndoToast({ message: 'a', undo });
    press(input);
    press(editable);
    expect(undo).not.toHaveBeenCalled();
    expect(press(document.body).defaultPrevented).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
  });
});
