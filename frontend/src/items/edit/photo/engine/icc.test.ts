/**
 * @file icc.test.ts
 * @description The colour profile helpers: a Display P3 profile is told from an sRGB one (colorants and transfer curve), and a profile written into a JPEG, a simple WebP and a PNG reads back the same, replacing the encoder's own and keeping the picture's other parts.
 */
import { describe, expect, it } from 'vitest';
import { embedIcc, isDisplayP3, readIcc } from './icc';

const s15 = (v: number) => {
  const n = Math.round(v * 65536) | 0;
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
};
const be32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** A minimal profile: header, rXYZ, gXYZ, bXYZ and a parametric rTRC. */
function profile(colorants: number[][], gamma = 2.4): Uint8Array {
  const xyz = (c: number[]) => [...text('XYZ '), 0, 0, 0, 0, ...s15(c[0] ?? 0), ...s15(c[1] ?? 0), ...s15(c[2] ?? 0)];
  const para = [...text('para'), 0, 0, 0, 0, 0, 3, 0, 0, ...s15(gamma), ...s15(1 / 1.055), ...s15(0.055 / 1.055), ...s15(1 / 12.92), ...s15(0.04045)];
  const data = [xyz(colorants[0] ?? []), xyz(colorants[1] ?? []), xyz(colorants[2] ?? []), para];
  const names = ['rXYZ', 'gXYZ', 'bXYZ', 'rTRC'];
  const start = 132 + names.length * 12;
  const table: number[] = [];
  let at = start;
  data.forEach((d, i) => {
    table.push(...text(names[i] ?? ''), ...be32(at), ...be32(d.length));
    at += d.length;
  });
  const header = new Array<number>(128).fill(0);
  header.splice(36, 4, ...text('acsp'));
  const all = [...header, ...be32(names.length), ...table, ...data.flat()];
  all.splice(0, 4, ...be32(all.length));
  return Uint8Array.from(all);
}

const P3 = profile([
  [0.5151, 0.2412, -0.0011],
  [0.292, 0.6922, 0.0419],
  [0.1571, 0.0666, 0.7841],
]);
const SRGB = profile([
  [0.4361, 0.2225, 0.0139],
  [0.3851, 0.7169, 0.0971],
  [0.1431, 0.0606, 0.7141],
]);

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9]);
function webp(): Uint8Array {
  const vp8l = [0x2f, ...[(9 & 0xff), (9 >> 8) | ((4 & 0x3) << 6), 4 >> 2, 0], 1, 2, 3];
  const body = [...text('WEBP'), ...text('VP8L'), vp8l.length, 0, 0, 0, ...vp8l, ...(vp8l.length % 2 ? [0] : [])];
  return Uint8Array.from([...text('RIFF'), body.length & 255, (body.length >> 8) & 255, 0, 0, ...body]);
}
function png(): Uint8Array {
  const chunk = (type: string, data: number[]) => [...be32(data.length), ...text(type), ...data, 0, 0, 0, 0];
  return Uint8Array.from([0x89, ...text('PNG'), 13, 10, 26, 10, ...chunk('IHDR', new Array<number>(13).fill(1)), ...chunk('sRGB', [0]), ...chunk('IDAT', [1, 2, 3]), ...chunk('IEND', [])]);
}

const roundTrip = async (bytes: Uint8Array, type: string) => new Uint8Array(await (await embedIcc(new Blob([bytes as BlobPart], { type }), P3)).arrayBuffer());

describe('icc', () => {
  it('tells Display P3 from sRGB and from a P3 with another curve', () => {
    expect(isDisplayP3(P3)).toBe(true);
    expect(isDisplayP3(SRGB)).toBe(false);
    expect(isDisplayP3(profile([[0.5151, 0.2412, -0.0011], [0.292, 0.6922, 0.0419], [0.1571, 0.0666, 0.7841]], 2.6))).toBe(false);
    expect(isDisplayP3(new Uint8Array(10))).toBe(false);
  });

  it('writes a profile into a JPEG after its JFIF segment and reads it back', async () => {
    const out = await roundTrip(jpeg, 'image/jpeg');
    expect(Array.from(out.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect(await readIcc(out)).toEqual(P3);
    // Writing again replaces it rather than adding a second.
    const again = await roundTrip(out, 'image/jpeg');
    expect(again.length).toBe(out.length);
    expect(Array.from(again.subarray(again.length - 8))).toEqual([0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9]);
  });

  it('turns a simple WebP into an extended one with the profile flag and chunk', async () => {
    const out = await roundTrip(webp(), 'image/webp');
    expect(String.fromCharCode(...out.subarray(12, 16))).toBe('VP8X');
    expect((out[20] ?? 0) & 0x20).toBe(0x20);
    expect(await readIcc(out)).toEqual(P3);
    expect(String.fromCharCode(...out.subarray(0, 4))).toBe('RIFF');
  });

  it('puts an iCCP chunk after the PNG header and drops the sRGB chunk', async () => {
    const out = await roundTrip(png(), 'image/png');
    const body = String.fromCharCode(...out);
    expect(body.indexOf('iCCP')).toBeGreaterThan(body.indexOf('IHDR'));
    expect(body.indexOf('iCCP')).toBeLessThan(body.indexOf('IDAT'));
    expect(body.includes('sRGB')).toBe(false);
    expect(await readIcc(out)).toEqual(P3);
  });
});
