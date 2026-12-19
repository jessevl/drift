/**
 * @file qr.test.ts
 * @description The QR encoder against known answers: Reed-Solomon check codewords of a published example, the BCH format and version words, and the full module matrices another encoder (the `qrcode` package, level M, byte mode) made for eleven payloads from version 1 to 10 (vectors.json, made with `qrcode` 1.5.4 from Yard: `QRCode.create([{data, mode: "byte"}], {errorCorrectionLevel: "M"})`).
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { reedSolomon } from './galois';
import { byteCapacity, dataCodewords, formatBits, versionBits } from './spec';
import { encodeQr } from './encode';
import vectors from './vectors.json';

const rowsOf = (matrix: boolean[][]) => matrix.map((row) => row.map((dark) => (dark ? '1' : '0')).join(''));

describe('Reed-Solomon', () => {
  it('gives the ten check codewords of the 1-M "HELLO WORLD" example', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(reedSolomon(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });
});

describe('format and version words', () => {
  it('level M with mask 0 is the bare XOR mask, and the other masks follow the table', () => {
    expect(formatBits(0).toString(2).padStart(15, '0')).toBe('101010000010010');
    expect(formatBits(1).toString(2).padStart(15, '0')).toBe('101000100100101');
    expect(formatBits(5).toString(2).padStart(15, '0')).toBe('100000011001110');
    expect(formatBits(7).toString(2).padStart(15, '0')).toBe('100101010100000');
  });

  it('gives the version words of the standard (annex D)', () => {
    expect(versionBits(7).toString(2).padStart(18, '0')).toBe('000111110010010100');
    expect(versionBits(8).toString(2).padStart(18, '0')).toBe('001000010110111100');
    expect(versionBits(10).toString(2).padStart(18, '0')).toBe('001010010011010011');
  });
});

describe('capacity', () => {
  it('matches the byte capacities of level M', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(byteCapacity)).toEqual([14, 26, 42, 62, 84, 106, 122, 152, 180, 213]);
    expect(dataCodewords(10)).toBe(216);
  });
});

describe('encodeQr', () => {
  for (const [name, vector] of Object.entries(vectors)) {
    it(`draws the same modules as the reference encoder: ${name} (version ${vector.version})`, () => {
      const matrix = encodeQr(vector.text);
      expect(matrix).not.toBeNull();
      expect(rowsOf(matrix ?? [])).toEqual(vector.rows);
    });
  }

  it('refuses a text that does not fit in version 10 and takes exactly 213 bytes', () => {
    expect(encodeQr('x'.repeat(214))).toBeNull();
    expect(encodeQr('x'.repeat(213))?.length).toBe(57);
  });

  it('draws a forced mask the same way the reference does when it chose that mask', () => {
    const hello = vectors.hello;
    expect(rowsOf(encodeQr(hello.text, hello.mask) ?? [])).toEqual(hello.rows);
    expect(rowsOf(encodeQr(hello.text, (hello.mask + 1) % 8) ?? [])).not.toEqual(hello.rows);
  });
});
