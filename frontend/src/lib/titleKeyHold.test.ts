/**
 * @file titleKeyHold.test.ts
 * @description The keys typed while a new page opens: held in order (Space too, and its keyup kept from a focused button), handed to the title once, released by a text field taking the focus or after a few seconds, and typed over the selected name.
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdTitleKeys, releaseTitleKeys, takeTitleKeys, typeIntoSelected } from './titleKeyHold';

function press(target: EventTarget, key: string) {
  const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(down);
  target.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
  return down;
}

afterEach(() => {
  releaseTitleKeys();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('titleKeyHold', () => {
  it('holds the keys typed from the start, in order, and hands them over once', () => {
    holdTitleKeys();
    for (const key of 'Quotes draft') press(document.body, key);
    expect(takeTitleKeys()).toEqual([...'Quotes draft']);
    expect(takeTitleKeys()).toEqual([]);
  });

  it('keeps the held keys from the focused button: a Space does not click the + again', () => {
    const button = document.createElement('button');
    const click = vi.fn();
    button.addEventListener('click', click);
    const keys = vi.fn();
    button.addEventListener('keydown', keys);
    button.addEventListener('keyup', keys);
    document.body.append(button);
    button.focus();
    holdTitleKeys();
    const down = press(button, ' ');
    expect(down.defaultPrevented).toBe(true);
    expect(keys).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });

  it('leaves shortcuts and keys in a text field alone, and a text field ends the hold', () => {
    holdTitleKeys();
    const shortcut = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(shortcut);
    expect(shortcut.defaultPrevented).toBe(false);
    const field = document.createElement('input');
    document.body.append(field);
    expect(press(field, 'a').defaultPrevented).toBe(false);
    expect(takeTitleKeys()).toEqual([]);
  });

  it('holds nothing when a text field already has the focus', () => {
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    holdTitleKeys();
    expect(press(document.body, 'a').defaultPrevented).toBe(false);
  });

  it('lets go after a few seconds when no title came', () => {
    vi.useFakeTimers();
    holdTitleKeys();
    press(document.body, 'a');
    vi.advanceTimersByTime(3000);
    expect(press(document.body, 'b').defaultPrevented).toBe(false);
    expect(takeTitleKeys()).toEqual([]);
  });

  it('types over the selected name, Backspace included', () => {
    expect(typeIntoSelected([...'Quotes'])).toBe('Quotes');
    expect(typeIntoSelected(['Q', 'x', 'Backspace', 'u'])).toBe('Qu');
    expect(typeIntoSelected(['Backspace'])).toBe('');
  });
});
