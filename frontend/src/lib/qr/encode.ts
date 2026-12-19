/**
 * @file encode.ts
 * @description A small QR code encoder: UTF-8 text in byte mode, error correction level M, versions 1 to 10, the mask with the lowest penalty. Returns the module matrix, which QrCode.tsx draws as an SVG.
 * Used by: features/settings/security/QrCode.tsx.
 *
 * Written here because the image of a link code must be drawn in the browser (the code is a credential and never goes to an image service) and the app takes no dependency for it. The result is checked against another encoder's matrices (qr.test.ts) and decodes with an independent reader.
 */
import { reedSolomon } from './galois';
import { ALIGNMENT, LAYOUT_M, MAX_VERSION, byteCapacity, countBits, dataCodewords, formatBits, sizeOf, versionBits } from './spec';

/** Rows of modules, `true` for dark. */
export type QrMatrix = boolean[][];

const PAD = [0xec, 0x11];

/** The smallest version that holds `length` bytes, or null when even version 10 does not. */
function pickVersion(length: number): number | null {
  for (let version = 1; version <= MAX_VERSION; version++) if (length <= byteCapacity(version)) return version;
  return null;
}

/** The data codewords of a byte-mode segment: mode, count, bytes, terminator and the alternating pad bytes. */
function dataBits(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const push = (value: number, width: number) => {
    for (let i = width - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, countBits(version));
  bytes.forEach((byte) => push(byte, 8));
  const capacity = dataCodewords(version) * 8;
  push(0, Math.min(4, capacity - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  for (let i = 0; bits.length < capacity; i++) push(PAD[i % 2] ?? 0, 8);
  return bits;
}

function toCodewords(bits: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  return out;
}

/** Splits into blocks, adds each block's check codewords and interleaves them column by column. */
function interleave(data: readonly number[], version: number): number[] {
  const layout = LAYOUT_M[version - 1];
  if (!layout) return [];
  const blocks: number[][] = [];
  let at = 0;
  for (const [count, size] of layout.groups) {
    for (let i = 0; i < count; i++) {
      blocks.push(data.slice(at, at + size));
      at += size;
    }
  }
  const checks = blocks.map((block) => reedSolomon(block, layout.ec));
  const out: number[] = [];
  const longest = Math.max(...blocks.map((block) => block.length));
  for (let i = 0; i < longest; i++) for (const block of blocks) if (i < block.length) out.push(block[i] ?? 0);
  for (let i = 0; i < layout.ec; i++) for (const check of checks) out.push(check[i] ?? 0);
  return out;
}

/** A grid that remembers which modules are function patterns (reserved), so data and masks skip them. */
class Grid {
  readonly size: number;
  readonly dark: boolean[][];
  readonly reserved: boolean[][];

  constructor(size: number) {
    this.size = size;
    this.dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    this.reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  }

  set(row: number, col: number, dark: boolean, reserve = true): void {
    if (row < 0 || col < 0 || row >= this.size || col >= this.size) return;
    (this.dark[row] as boolean[])[col] = dark;
    if (reserve) (this.reserved[row] as boolean[])[col] = true;
  }

  get(row: number, col: number): boolean {
    return this.dark[row]?.[col] === true;
  }

  isReserved(row: number, col: number): boolean {
    return this.reserved[row]?.[col] === true;
  }

  clone(): Grid {
    const copy = new Grid(this.size);
    this.dark.forEach((row, r) => row.forEach((value, c) => copy.set(r, c, value, false)));
    this.reserved.forEach((row, r) => row.forEach((value, c) => ((copy.reserved[r] as boolean[])[c] = value)));
    return copy;
  }
}

function finder(grid: Grid, row: number, col: number): void {
  // The 7 × 7 finder and its one-module light separator (clipped at the edges by set()).
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      grid.set(row + r, col + c, r >= 0 && r <= 6 && c >= 0 && c <= 6 && ring !== 2);
    }
  }
}

function alignment(grid: Grid, row: number, col: number): void {
  for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) grid.set(row + r, col + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
}

/** Finders, timing, alignment, the dark module, and room for the format and version information. */
function drawFunctionPatterns(grid: Grid, version: number): void {
  const size = grid.size;
  finder(grid, 0, 0);
  finder(grid, 0, size - 7);
  finder(grid, size - 7, 0);
  for (let i = 8; i < size - 8; i++) {
    grid.set(6, i, i % 2 === 0);
    grid.set(i, 6, i % 2 === 0);
  }
  const centres = ALIGNMENT[version - 1] ?? [];
  const last = centres.length - 1;
  centres.forEach((row, i) =>
    centres.forEach((col, j) => {
      // The three corners taken by finders carry no alignment pattern.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      alignment(grid, row, col);
    }),
  );
  // Room for the format information; the timing modules that cross it stay as they are.
  const reserve = (row: number, col: number) => grid.set(row, col, grid.get(row, col));
  for (let i = 0; i < 9; i++) {
    reserve(8, i);
    reserve(i, 8);
  }
  for (let i = 0; i < 8; i++) {
    reserve(8, size - 1 - i);
    reserve(size - 1 - i, 8);
  }
  grid.set(size - 8, 8, true); // the dark module
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      grid.set(Math.floor(i / 3), (i % 3) + size - 11, dark);
      grid.set((i % 3) + size - 11, Math.floor(i / 3), dark);
    }
  }
}

function drawFormat(grid: Grid, mask: number): void {
  const size = grid.size;
  const bits = formatBits(mask);
  for (let i = 0; i < 15; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    // First copy around the top-left finder, second copy split between the other two.
    if (i < 6) grid.set(i, 8, dark);
    else if (i < 8) grid.set(i + 1, 8, dark);
    else grid.set(size - 15 + i, 8, dark);
    if (i < 8) grid.set(8, size - 1 - i, dark);
    else if (i < 9) grid.set(8, 15 - i - 1 + 1, dark);
    else grid.set(8, 15 - i - 1, dark);
  }
  grid.set(size - 8, 8, true);
}

/** Places the codeword bits in the zig-zag of two-column strips from the bottom right, skipping reserved modules. */
function placeData(grid: Grid, codewords: readonly number[]): void {
  const size = grid.size;
  let bit = 0;
  const total = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--; // the vertical timing pattern owns column 6
    for (let i = 0; i < size; i++) {
      const row = upward ? size - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (grid.isReserved(row, c)) continue;
        const dark = bit < total && (((codewords[bit >>> 3] ?? 0) >>> (7 - (bit & 7))) & 1) === 1;
        grid.set(row, c, dark, false);
        bit++;
      }
    }
    upward = !upward;
  }
}

function masked(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return (((row * col) % 3) + ((row + col) % 2)) % 2 === 0;
  }
}

function applyMask(grid: Grid, mask: number): void {
  for (let row = 0; row < grid.size; row++) {
    for (let col = 0; col < grid.size; col++) {
      if (!grid.isReserved(row, col) && masked(mask, row, col)) grid.set(row, col, !grid.get(row, col), false);
    }
  }
}

/** The penalty of a finished grid by the four rules of the standard: runs, 2 × 2 blocks, finder-like rows, balance. */
function penalty(grid: Grid): number {
  const size = grid.size;
  let points = 0;
  let dark = 0;
  for (let line = 0; line < size; line++) {
    for (const horizontal of [true, false]) {
      const at = (i: number) => (horizontal ? grid.get(line, i) : grid.get(i, line));
      let run = 1;
      let window = 0;
      for (let i = 0; i < size; i++) {
        if (i > 0 && at(i) === at(i - 1)) run++;
        else {
          if (run >= 5) points += 3 + (run - 5);
          run = 1;
        }
        window = ((window << 1) & 0x7ff) | (at(i) ? 1 : 0);
        if (i >= 10 && (window === 0x5d0 || window === 0x05d)) points += 40;
      }
      if (run >= 5) points += 3 + (run - 5);
    }
    for (let col = 0; col < size; col++) if (grid.get(line, col)) dark++;
  }
  for (let row = 0; row < size - 1; row++) {
    for (let col = 0; col < size - 1; col++) {
      const sum = Number(grid.get(row, col)) + Number(grid.get(row, col + 1)) + Number(grid.get(row + 1, col)) + Number(grid.get(row + 1, col + 1));
      if (sum === 0 || sum === 4) points += 3;
    }
  }
  return points + Math.abs(Math.ceil((dark * 100) / (size * size) / 5) - 10) * 10;
}

/**
 * Encodes `text` (as UTF-8 bytes) at level M. Returns null when it does not fit in version 10 (213 bytes).
 * `mask` forces a mask pattern (0 to 7); the default is the one with the lowest penalty, the first on a tie.
 */
export function encodeQr(text: string, mask?: number): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  const version = pickVersion(bytes.length);
  if (version === null) return null;
  const codewords = interleave(toCodewords(dataBits(bytes, version)), version);

  const base = new Grid(sizeOf(version));
  drawFunctionPatterns(base, version);
  placeData(base, codewords);

  const build = (m: number): Grid => {
    const grid = base.clone();
    drawFormat(grid, m);
    applyMask(grid, m);
    return grid;
  };
  if (mask !== undefined) return build(mask).dark;
  let best: Grid | null = null;
  let bestPenalty = Infinity;
  for (let m = 0; m < 8; m++) {
    const grid = build(m);
    const score = penalty(grid);
    if (score < bestPenalty) {
      best = grid;
      bestPenalty = score;
    }
  }
  return (best ?? build(0)).dark;
}
