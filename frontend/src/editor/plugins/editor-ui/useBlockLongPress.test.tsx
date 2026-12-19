/**
 * @file useBlockLongPress.test.tsx
 * @description A long press on a block's part that is not text (a void part such as a picture, or the block's margin) counts after 500 ms; text, controls,
 * a moving finger and a second finger do not; the lifted finger's click is swallowed after it.
 */
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { longPressBlock, useBlockLongPress } from './useBlockLongPress';

let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  host.innerHTML = `
    <div data-yoopta-block-id="b1" class="margin">
      <div data-slate-editor="true" contenteditable="true">
        <p data-slate-node="element"><span data-slate-leaf="true"><span data-slate-string="true" class="text">Alpha</span></span></p>
        <div data-slate-void="true"><img class="picture" alt="" /><button class="control">Replace</button></div>
      </div>
    </div>`;
  document.body.appendChild(host);
});

afterEach(() => {
  host.remove();
  vi.useRealTimers();
});

const el = (selector: string): Element => {
  const found = host.querySelector(selector);
  if (!found) throw new Error(selector);
  return found;
};

const touch = (node: Element, type: string, x = 20, y = 20, fingers = 1) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const points = Array.from({ length: fingers }, () => ({ clientX: x, clientY: y }));
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : points });
  node.dispatchEvent(event);
  return event;
};

describe('longPressBlock', () => {
  it('takes a void part and the block margin, not text or a control', () => {
    expect(longPressBlock(el('.picture'))?.getAttribute('data-yoopta-block-id')).toBe('b1');
    expect(longPressBlock(el('.margin'))?.getAttribute('data-yoopta-block-id')).toBe('b1');
    expect(longPressBlock(el('.text'))).toBeNull();
    expect(longPressBlock(el('p'))).toBeNull();
    expect(longPressBlock(el('.control'))).toBeNull();
    expect(longPressBlock(host)).toBeNull();
  });
});

describe('useBlockLongPress', () => {
  it('counts a still press of 500 ms on a picture, and swallows the click after it', () => {
    const onLongPress = vi.fn();
    renderHook(() => useBlockLongPress(true, onLongPress));
    touch(el('.picture'), 'touchstart');
    vi.advanceTimersByTime(499);
    expect(onLongPress).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onLongPress).toHaveBeenCalledWith(el('[data-yoopta-block-id]'));
    expect(touch(el('.picture'), 'touchend').defaultPrevented).toBe(true);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    el('.picture').dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
  });

  it('leaves text, a moving finger, two fingers and a short tap alone', () => {
    const onLongPress = vi.fn();
    renderHook(() => useBlockLongPress(true, onLongPress));
    touch(el('.text'), 'touchstart');
    vi.advanceTimersByTime(600);
    touch(el('.picture'), 'touchstart');
    touch(el('.picture'), 'touchmove', 20, 40);
    vi.advanceTimersByTime(600);
    touch(el('.picture'), 'touchstart', 20, 20, 2);
    vi.advanceTimersByTime(600);
    touch(el('.picture'), 'touchstart');
    vi.advanceTimersByTime(200);
    touch(el('.picture'), 'touchend');
    vi.advanceTimersByTime(600);
    expect(onLongPress).not.toHaveBeenCalled();
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    el('.picture').dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });

  it('does nothing while off', () => {
    const onLongPress = vi.fn();
    renderHook(() => useBlockLongPress(false, onLongPress));
    touch(el('.picture'), 'touchstart');
    vi.advanceTimersByTime(600);
    expect(onLongPress).not.toHaveBeenCalled();
  });
});
