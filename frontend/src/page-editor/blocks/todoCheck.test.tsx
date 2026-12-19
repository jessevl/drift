/**
 * @file todoCheck.test.tsx
 * @description The to-do box of the page editor:
 * mousedown toggles, a tap toggles once and is cancelled, the mouse events after a tap are ignored, a scroll toggles nothing, the
 * editable gives up its focus on touchstart, and a read-only page toggles nothing.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TodoCheck } from './todoCheck';

const point = (x: number, y: number) => ({ clientX: x, clientY: y });

function fireTouch(node: Element, type: 'touchstart' | 'touchend', points: Array<{ clientX: number; clientY: number }>) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === 'touchend' ? 'changedTouches' : 'touches', { value: points });
  node.dispatchEvent(event);
  return event;
}

function tap(node: Element, from = point(10, 10), to = from) {
  fireTouch(node, 'touchstart', [from]);
  return fireTouch(node, 'touchend', [to]);
}

function box(checked = false, readOnly = false) {
  const onToggle = vi.fn();
  render(<TodoCheck checked={checked} readOnly={readOnly} onToggle={onToggle} />);
  return { onToggle, button: screen.getByRole('button') };
}

describe('TodoCheck', () => {
  it('is labelled by what pressing it does', () => {
    box(false);
    expect(screen.getByRole('button', { name: 'Mark as checked' })).toBeTruthy();
  });

  it('toggles on mousedown, which it cancels so the caret stays in the text', () => {
    const { onToggle, button } = box(true);
    expect(button.getAttribute('aria-label')).toBe('Mark as unchecked');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('toggles once on a tap and cancels its touchend, ignoring the mouse events the browser makes after it', () => {
    const { onToggle, button } = box();
    expect(tap(button).defaultPrevented).toBe(true);
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('a touch that moves more than 10 px is a scroll and toggles nothing; a touchend alone neither', () => {
    const { onToggle, button } = box();
    expect(tap(button, point(10, 10), point(12, 40)).defaultPrevented).toBe(false);
    fireTouch(button, 'touchend', [point(10, 10)]);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('the editable gives up its focus on touchstart, so Android has nothing to raise the keyboard for', () => {
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    document.body.appendChild(editable);
    editable.focus();
    const { button } = box();
    fireTouch(button, 'touchstart', [point(10, 10)]);
    expect(document.activeElement).not.toBe(editable);
    editable.remove();
  });

  it('toggles nothing on a read-only page', () => {
    const { onToggle, button } = box(false, true);
    tap(button);
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(onToggle).not.toHaveBeenCalled();
  });
});
