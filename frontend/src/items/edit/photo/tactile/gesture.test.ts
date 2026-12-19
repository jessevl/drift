/**
 * @file gesture.test.ts
 * @description The value gesture: values are delivered once per animation frame (the newest wins), a flush delivers the queued one at once, a cancel drops it; the detent's haptic tick only on touch, never with reduced motion.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const haptic = vi.hoisted(() => vi.fn());
vi.mock('@frameer/lib/haptics', () => ({ hapticSelection: haptic }));

import { detentFeedback, frameBatcher } from './gesture';

function frames() {
  const queue: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => queue.push(cb));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    queue[id - 1] = () => undefined;
  });
  return () => queue.splice(0).forEach((cb) => cb());
}

afterEach(() => {
  vi.unstubAllGlobals();
  haptic.mockClear();
});

describe('frameBatcher', () => {
  it('delivers only the newest value of a frame', () => {
    const tick = frames();
    const got: number[] = [];
    const b = frameBatcher<number>((v) => got.push(v));
    b.push(1);
    b.push(2);
    b.push(3);
    expect(got).toEqual([]);
    tick();
    expect(got).toEqual([3]);
    b.push(4);
    tick();
    expect(got).toEqual([3, 4]);
  });

  it('flushes the queued value at once, and only once', () => {
    const tick = frames();
    const got: number[] = [];
    const b = frameBatcher<number>((v) => got.push(v));
    b.push(7);
    b.flush();
    tick();
    b.flush();
    expect(got).toEqual([7]);
  });

  it('drops the queued value on cancel', () => {
    const tick = frames();
    const got: number[] = [];
    const b = frameBatcher<number>((v) => got.push(v));
    b.push(7);
    b.cancel();
    tick();
    expect(got).toEqual([]);
  });
});

describe('detentFeedback', () => {
  it('ticks on touch only', () => {
    detentFeedback('mouse');
    expect(haptic).not.toHaveBeenCalled();
    detentFeedback('touch');
    expect(haptic).toHaveBeenCalledTimes(1);
  });

  it('stays still under reduced motion', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    const animate = vi.fn();
    detentFeedback('touch', { animate } as unknown as Element);
    expect(haptic).not.toHaveBeenCalled();
    expect(animate).not.toHaveBeenCalled();
  });
});
