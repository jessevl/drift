/**
 * @file galois.ts
 * @description Reed-Solomon error correction over GF(256) with the QR code polynomial 0x11D: the check codewords of one block.
 * Used by: encode.ts.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

// Powers of 2 modulo x^8 + x^4 + x^3 + x^2 + 1; the table is doubled so a product needs no modulo.
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255] ?? 0;

function multiply(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[(LOG[a] ?? 0) + (LOG[b] ?? 0)] ?? 0;
}

/** The generator polynomial of degree `degree`, highest power first without the leading 1. */
function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    poly.forEach((coefficient, j) => {
      next[j] = (next[j] ?? 0) ^ coefficient;
      next[j + 1] = (next[j + 1] ?? 0) ^ multiply(coefficient, EXP[i] ?? 0);
    });
    poly = next;
  }
  return poly.slice(1);
}

/** The `ecLength` check codewords of `data`: the remainder of data·x^ecLength divided by the generator. */
export function reedSolomon(data: readonly number[], ecLength: number): number[] {
  const gen = generator(ecLength);
  const rest = new Array<number>(ecLength).fill(0);
  for (const byte of data) {
    const factor = byte ^ (rest.shift() ?? 0);
    rest.push(0);
    gen.forEach((coefficient, i) => {
      rest[i] = (rest[i] ?? 0) ^ multiply(coefficient, factor);
    });
  }
  return rest;
}
