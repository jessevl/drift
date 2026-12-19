/**
 * @file trackDrag.test.ts
 * @description A tool's drag follows its own pointer until it is released, and a second finger (a pinch beginning) cancels it instead.
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { trackDrag } from './trackDrag';

const fire = (type: string, init: PointerEventInit, capture = false) => window.dispatchEvent(new PointerEvent(type, { bubbles: !capture, ...init }));

function setup() {
  const handlers = { move: vi.fn(), end: vi.fn(), cancel: vi.fn() };
  trackDrag({ pointerId: 1 }, handlers);
  return handlers;
}

describe('trackDrag', () => {
  it('follows its pointer until it is released', () => {
    const h = setup();
    fire('pointermove', { pointerId: 1, clientX: 10 });
    fire('pointermove', { pointerId: 2, clientX: 99 });
    fire('pointerup', { pointerId: 1 });
    fire('pointermove', { pointerId: 1, clientX: 20 });
    expect(h.move).toHaveBeenCalledTimes(1);
    expect(h.end).toHaveBeenCalledTimes(1);
    expect(h.cancel).not.toHaveBeenCalled();
  });

  it('is cancelled by a second finger and by pointercancel', () => {
    const h = setup();
    fire('pointerdown', { pointerId: 2, pointerType: 'touch' });
    fire('pointerup', { pointerId: 1 });
    expect(h.cancel).toHaveBeenCalledTimes(1);
    expect(h.end).not.toHaveBeenCalled();
    const other = setup();
    fire('pointercancel', { pointerId: 1 });
    expect(other.cancel).toHaveBeenCalledTimes(1);
  });

  it('ignores a mouse click elsewhere', () => {
    const h = setup();
    fire('pointerdown', { pointerId: 5, pointerType: 'mouse' });
    expect(h.cancel).not.toHaveBeenCalled();
    fire('pointerup', { pointerId: 1 });
  });
});
