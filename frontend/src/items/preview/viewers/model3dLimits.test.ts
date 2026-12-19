/**
 * @file model3dLimits.test.ts
 * @description Tests the triangle counting and the size caps of the 3D viewer.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { MAX_MODEL_BYTES, MAX_TRIANGLES, stlTriangleCount, withinLimits } from './model3dLimits';

function binaryStl(triangles: number): ArrayBuffer {
  const buffer = new ArrayBuffer(84 + triangles * 50);
  new DataView(buffer).setUint32(80, triangles, true);
  return buffer;
}

describe('stlTriangleCount', () => {
  it('reads the count of a binary STL whose header agrees with its size', () => {
    expect(stlTriangleCount(binaryStl(12))).toBe(12);
    expect(stlTriangleCount(binaryStl(0))).toBe(0);
  });

  it('does not trust a header that lies about the size', () => {
    const lying = new ArrayBuffer(1000);
    new DataView(lying).setUint32(80, 4_000_000_000, true);
    expect(stlTriangleCount(lying)).toBe(4);
  });

  it('estimates an ASCII STL from its size', () => {
    expect(stlTriangleCount(new TextEncoder().encode('solid x\n'.repeat(1000)).buffer)).toBe(Math.ceil(8000 / 250));
  });
});

describe('withinLimits', () => {
  it('refuses big files and too many triangles', () => {
    expect(withinLimits(1000, 100)).toBe(true);
    expect(withinLimits(MAX_MODEL_BYTES, MAX_TRIANGLES)).toBe(true);
    expect(withinLimits(MAX_MODEL_BYTES + 1, 10)).toBe(false);
    expect(withinLimits(10, MAX_TRIANGLES + 1)).toBe(false);
  });
});
