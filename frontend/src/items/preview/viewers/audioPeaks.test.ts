/**
 * @file audioPeaks.test.ts
 * @description Tests the waveform peaks and the clock text of the audio player.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { computePeaks, formatClock } from './audioPeaks';

describe('computePeaks', () => {
  it('takes the largest sample of each slice, scaled to the loudest', () => {
    const samples = new Float32Array([0.1, -0.2, 0.4, 0.05, -0.8, 0.1, 0, 0]);
    const peaks = computePeaks(samples, 4);
    [0.25, 0.5, 1, 0].forEach((want, i) => expect(peaks[i]).toBeCloseTo(want, 5));
  });

  it('gives zeros for silence and nothing for no samples or bars', () => {
    expect(computePeaks(new Float32Array(100), 5)).toEqual([0, 0, 0, 0, 0]);
    expect(computePeaks(new Float32Array(0), 5)).toEqual([]);
    expect(computePeaks(new Float32Array(10), 0)).toEqual([]);
  });

  it('handles fewer samples than bars', () => {
    const peaks = computePeaks(new Float32Array([1, 0.5]), 6);
    expect(peaks).toHaveLength(6);
    expect(Math.max(...peaks)).toBe(1);
  });
});

describe('formatClock', () => {
  it('writes minutes and seconds, and hours when needed', () => {
    expect(formatClock(5)).toBe('0:05');
    expect(formatClock(207.9)).toBe('3:27');
    expect(formatClock(3723)).toBe('1:02:03');
  });

  it('reads 0:00 for anything that is not a position', () => {
    expect(formatClock(NaN)).toBe('0:00');
    expect(formatClock(Infinity)).toBe('0:00');
    expect(formatClock(-4)).toBe('0:00');
  });
});
