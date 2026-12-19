/**
 * @file windowJump.test.ts
 * @description When the grid asks a windowed base for rows: only when a visible line is outside the loaded window, aimed at the middle of what is visible.
 */
import { describe, expect, it } from 'vitest';
import { jumpTarget } from './windowJump';

describe('jumpTarget', () => {
  it('asks for nothing while every visible line is loaded', () => {
    expect(jumpTarget(10, 40, 0, 200)).toBeNull();
    expect(jumpTarget(1000, 1030, 1000, 200)).toBeNull();
  });

  it('aims at the middle of the visible lines when they are past or before the window', () => {
    expect(jumpTarget(30_000, 30_040, 0, 200)).toBe(30_020);
    expect(jumpTarget(5, 45, 1000, 200)).toBe(25);
    expect(jumpTarget(150, 210, 0, 200)).toBe(180);
  });
});
