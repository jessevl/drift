/**
 * @file thumbhash.test.ts
 * @description Checks the ThumbHash decoder against hashes the server's encoder produced for known images (see backend/internal/thumbs/thumbhash_test.go).
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { decodeThumbHash, thumbHashAspectRatio, thumbHashBytes } from './thumbhash';

const hex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const pixel = (d: ReturnType<typeof decodeThumbHash>, x: number, y: number): number[] => Array.from(d.rgba.slice((y * d.w + x) * 4, (y * d.w + x) * 4 + 4));

describe('decodeThumbHash', () => {
  it('decodes a solid grey image (opacity 200 of 255) to its premultiplied grey', () => {
    const d = decodeThumbHash(hex('27088205000c4bb9768781f7b800000000004b9b878770c897'));
    expect(d.w * d.h * 4).toBe(d.rgba.length);
    const [r = 0, g = 0, b = 0, a = 0] = pixel(d, Math.floor(d.w / 2), Math.floor(d.h / 2));
    for (const channel of [r, g, b]) expect(Math.abs(channel - 157)).toBeLessThan(12); // 200 × 200/255
    expect(Math.abs(a - 200)).toBeLessThan(10);
  });

  it('decodes a gradient from dark top-left to light bottom-right, in the landscape shape of the source', () => {
    const hash = hex('df070e0d9a70777771787878887887878f8007f778'); // a 60 x 40 image
    const d = decodeThumbHash(hash);
    expect(d.w).toBeGreaterThan(d.h);
    expect(thumbHashAspectRatio(hash)).toBeGreaterThan(1);
    const topLeft = pixel(d, 1, 1);
    const bottomRight = pixel(d, d.w - 2, d.h - 2);
    expect((topLeft[0] ?? 0) + (topLeft[1] ?? 0)).toBeLessThan((bottomRight[0] ?? 0) + (bottomRight[1] ?? 0));
  });

  it('keeps the transparency of an image with alpha', () => {
    const d = decodeThumbHash(hex('1e488e0b0e3a90a2887888a24f27fa74707a7788887888')); // 30 x 50, left half transparent
    expect(d.w).toBeLessThan(d.h);
    expect(pixel(d, 1, Math.floor(d.h / 2))[3] ?? 255).toBeLessThan(200);
  });
});

describe('thumbHashBytes', () => {
  it('reads base64 and refuses anything else', () => {
    expect(thumbHashBytes(btoa('abcdef'))).toEqual(Uint8Array.from([97, 98, 99, 100, 101, 102]));
    expect(thumbHashBytes('')).toBeNull();
    expect(thumbHashBytes('!!not base64!!')).toBeNull();
    expect(thumbHashBytes(btoa('ab'))).toBeNull();
  });
});
