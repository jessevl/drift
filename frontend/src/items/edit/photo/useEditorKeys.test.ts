/**
 * @file useEditorKeys.test.ts
 * @description The editor's shortcuts reach their actions: M masks, O the mask overlay, Delete the selected spot, C crop, the tool numbers, H, S and ?; +, − and 0 zoom; keys typed into a text field and with a modifier other than the editor's are left alone.
 * @vitest-environment jsdom
 */
import { renderHook } from '@testing-library/react';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useEditorKeys, type EditorKeyActions } from './useEditorKeys';

function setup() {
  const a: EditorKeyActions = { hold: vi.fn(), sideBySide: vi.fn(), split: vi.fn(), tool: vi.fn(), heal: vi.fn(), help: vi.fn(), clipping: vi.fn(), crop: vi.fn(), masks: vi.fn(), overlay: vi.fn(), remove: vi.fn(), undo: vi.fn(), redo: vi.fn(), copy: vi.fn(), paste: vi.fn(), zoom: vi.fn(), escape: vi.fn() };
  const { result } = renderHook(() => useEditorKeys(a));
  const press = (key: string, target: EventTarget = document.body, extra: Partial<React.KeyboardEvent> = {}) =>
    result.current.onKeyDown({ key, target, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, stopPropagation: () => undefined, preventDefault: () => undefined, ...extra } as unknown as React.KeyboardEvent);
  return { a, press };
}

describe('useEditorKeys', () => {
  it('opens masks with M, toggles the overlay with O and removes a spot with Delete', () => {
    const { a, press } = setup();
    press('m');
    press('o');
    press('Delete');
    press('c');
    expect(a.masks).toHaveBeenCalledTimes(1);
    expect(a.overlay).toHaveBeenCalledTimes(1);
    expect(a.remove).toHaveBeenCalledTimes(1);
    expect(a.crop).toHaveBeenCalledTimes(1);
  });

  it('picks tools by number, H heal, S split and ? the shortcut list', () => {
    const { a, press } = setup();
    press('3');
    press('h');
    press('s');
    press('?', document.body, { shiftKey: true });
    expect(a.tool).toHaveBeenCalledWith(2);
    expect(a.heal).toHaveBeenCalledTimes(1);
    expect(a.split).toHaveBeenCalledTimes(1);
    expect(a.help).toHaveBeenCalledTimes(1);
  });

  it('zooms in with + or =, out with − and back to fit with 0', () => {
    const { a, press } = setup();
    press('+', document.body, { shiftKey: true });
    press('=');
    press('-');
    press('0');
    expect(a.zoom).toHaveBeenNthCalledWith(1, 1);
    expect(a.zoom).toHaveBeenNthCalledWith(2, 1);
    expect(a.zoom).toHaveBeenNthCalledWith(3, -1);
    expect(a.zoom).toHaveBeenNthCalledWith(4, 0);
  });

  it('leaves text fields and other modifiers alone', () => {
    const { a, press } = setup();
    const input = document.createElement('input');
    press('m', input);
    press('m', document.body, { altKey: true });
    expect(a.masks).not.toHaveBeenCalled();
  });
});
