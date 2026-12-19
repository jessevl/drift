/**
 * @file curvePoints.test.ts
 * @description Editing a point curve: a moved point stays between its neighbours and the ends keep their input; a new point is sorted in and refused when too close to another or when the curve is full.
 */
import { describe, expect, it } from 'vitest';
import { addPoint, movePoint, type Points } from './curvePoints';

const curve: Points = [
  [0, 0],
  [0.5, 0.5],
  [1, 1],
];

describe('movePoint', () => {
  it('keeps a middle point between its neighbours and inside the graph', () => {
    expect(movePoint(curve, 1, 1.4, 1.2)[1]).toEqual([0.99, 1]);
    expect(movePoint(curve, 1, -1, -1)[1]).toEqual([0.01, 0]);
  });

  it('moves the ends only up and down', () => {
    expect(movePoint(curve, 0, 0.3, 0.2)[0]).toEqual([0, 0.2]);
    expect(movePoint(curve, 2, 0.3, 0.8)[2]).toEqual([1, 0.8]);
  });

  it('leaves the curve it was given alone', () => {
    movePoint(curve, 1, 0.7, 0.7);
    expect(curve[1]).toEqual([0.5, 0.5]);
  });
});

describe('addPoint', () => {
  it('sorts the new point in and says where', () => {
    const added = addPoint(curve, 0.25, 0.3);
    expect(added?.index).toBe(1);
    expect(added?.points.map((p) => p[0])).toEqual([0, 0.25, 0.5, 1]);
  });

  it('refuses a point next to another, or a seventeenth', () => {
    expect(addPoint(curve, 0.51, 0.5)).toBeNull();
    const full: Points = Array.from({ length: 16 }, (_, i) => [i / 15, i / 15]);
    expect(addPoint(full, 0.53, 0.5)).toBeNull();
  });
});
