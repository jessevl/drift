/**
 * @file stageScroll.test.ts
 * @description The sticky-offset helpers: both read the live `--stage-pin` and fall back to `--stage-top` where nothing writes it (a desktop), and the sticky one takes off the padding the scroller adds.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { STAGE_PIN_TOP, STAGE_STICKY } from './stageScroll';

describe('stage pin helpers', () => {
  it('pin under the live chrome edge, falling back to the stage top', () => {
    expect(STAGE_PIN_TOP).toBe('top-[var(--stage-pin,var(--stage-top))]');
    expect(STAGE_STICKY).toBe('sticky top-[calc(var(--stage-pin,var(--stage-top))-var(--stage-top))]');
  });
});
