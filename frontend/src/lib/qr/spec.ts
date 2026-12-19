/**
 * @file spec.ts
 * @description The QR code tables this encoder needs: error correction level M for versions 1 to 10 (block layout, alignment pattern centres, capacity) and the BCH codes of the format and version information.
 * Used by: encode.ts.
 *
 * Level M and versions up to 10 (57 × 57 modules, 213 bytes) are enough for a link and a one-time code; a longer text is refused rather than guessed at.
 */

export interface BlockLayout {
  /** Check codewords per block. */
  ec: number;
  /** [number of blocks, data codewords per block] groups. */
  groups: readonly [number, number][];
}

/** ISO/IEC 18004 table 9, level M, indexed by version - 1. */
export const LAYOUT_M: readonly BlockLayout[] = [
  { ec: 10, groups: [[1, 16]] },
  { ec: 16, groups: [[1, 28]] },
  { ec: 26, groups: [[1, 44]] },
  { ec: 18, groups: [[2, 32]] },
  { ec: 24, groups: [[2, 43]] },
  { ec: 16, groups: [[4, 27]] },
  { ec: 18, groups: [[4, 31]] },
  { ec: 22, groups: [[2, 38], [2, 39]] },
  { ec: 22, groups: [[3, 36], [2, 37]] },
  { ec: 26, groups: [[4, 43], [1, 44]] },
];

export const MAX_VERSION = LAYOUT_M.length;

/** Alignment pattern centres (rows and columns), indexed by version - 1. */
export const ALIGNMENT: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

export function sizeOf(version: number): number {
  return 17 + 4 * version;
}

export function dataCodewords(version: number): number {
  const layout = LAYOUT_M[version - 1];
  return layout ? layout.groups.reduce((sum, [blocks, size]) => sum + blocks * size, 0) : 0;
}

/** Bits of the character count in byte mode: 8 up to version 9, 16 from version 10. */
export function countBits(version: number): number {
  return version < 10 ? 8 : 16;
}

/** How many bytes of text fit in a version at level M. */
export function byteCapacity(version: number): number {
  return Math.floor((dataCodewords(version) * 8 - 4 - countBits(version)) / 8);
}

function bchDigits(value: number): number {
  let digits = 0;
  for (let v = value; v !== 0; v >>>= 1) digits++;
  return digits;
}

/** `value` followed by the BCH remainder of value·x^shift for `poly`. */
function bch(value: number, poly: number, shift: number): number {
  let remainder = value << shift;
  while (bchDigits(remainder) >= bchDigits(poly)) remainder ^= poly << (bchDigits(remainder) - bchDigits(poly));
  return (value << shift) | remainder;
}

/** The 15 format bits for level M (bits 00) and a mask: BCH(15,5) masked with 101010000010010. */
export function formatBits(mask: number): number {
  return bch(mask, 0x537, 10) ^ 0x5412;
}

/** The 18 version bits (versions 7 and up): BCH(18,6). */
export function versionBits(version: number): number {
  return bch(version, 0x1f25, 12);
}
