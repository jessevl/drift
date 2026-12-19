/**
 * @file thumbhash.ts
 * @description ThumbHash decoder: turns the ~30 byte `thumbHash` of a file into a 32 px blurred image, shown as a tile's placeholder until the real thumbnail has loaded.
 * Adapted from https://github.com/evanw/thumbhash (thumbhash.js, `thumbHashToRGBA`), Copyright (c) 2023 Evan Wallace, MIT License:
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files
 * (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge,
 * publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions: the above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 *
 * Only the decoder is here (the server's thumbnail job encodes, in Go). Written without the library so no dependency is added.
 * Used by: the thumbnail placeholder of tiles and cards (items/children/Thumb.tsx).
 */

export interface DecodedThumbHash {
  w: number;
  h: number;
  /** RGBA bytes, w × h × 4. */
  rgba: Uint8ClampedArray<ArrayBuffer>;
}

/** The width divided by the height the hash was made from, roughly. */
export function thumbHashAspectRatio(hash: Uint8Array): number {
  const header = hash[3] ?? 0;
  const hasAlpha = (hash[2] ?? 0) & 0x80;
  const isLandscape = (hash[4] ?? 0) & 0x80;
  const lx = isLandscape ? (hasAlpha ? 5 : 7) : header & 7;
  const ly = isLandscape ? header & 7 : hasAlpha ? 5 : 7;
  return lx / ly;
}

/** Decodes a ThumbHash into pixels (at most 32 px on the long side). */
export function decodeThumbHash(hash: Uint8Array): DecodedThumbHash {
  const byte = (i: number): number => hash[i] ?? 0;
  const header24 = byte(0) | (byte(1) << 8) | (byte(2) << 16);
  const header16 = byte(3) | (byte(4) << 8);
  const lDc = (header24 & 63) / 63;
  const pDc = ((header24 >> 6) & 63) / 31.5 - 1;
  const qDc = ((header24 >> 12) & 63) / 31.5 - 1;
  const lScale = ((header24 >> 18) & 31) / 31;
  const hasAlpha = header24 >> 23 !== 0;
  const pScale = ((header16 >> 3) & 63) / 63;
  const qScale = ((header16 >> 9) & 63) / 63;
  const isLandscape = header16 >> 15 !== 0;
  const lx = Math.max(3, isLandscape ? (hasAlpha ? 5 : 7) : header16 & 7);
  const ly = Math.max(3, isLandscape ? header16 & 7 : hasAlpha ? 5 : 7);
  const aDc = hasAlpha ? (byte(5) & 15) / 15 : 1;
  const aScale = (byte(5) >> 4) / 15;

  // The varying factors; saturation is boosted by 1.25 to make up for the quantization.
  const acStart = hasAlpha ? 6 : 5;
  let acIndex = 0;
  const channel = (nx: number, ny: number, scale: number): number[] => {
    const ac: number[] = [];
    for (let cy = 0; cy < ny; cy++) {
      for (let cx = cy ? 0 : 1; cx * ny < nx * (ny - cy); cx++) {
        const nibble = (byte(acStart + (acIndex >> 1)) >> ((acIndex & 1) << 2)) & 15;
        acIndex++;
        ac.push((nibble / 7.5 - 1) * scale);
      }
    }
    return ac;
  };
  const lAc = channel(lx, ly, lScale);
  const pAc = channel(3, 3, pScale * 1.25);
  const qAc = channel(3, 3, qScale * 1.25);
  const aAc = hasAlpha ? channel(5, 5, aScale) : [];

  const ratio = thumbHashAspectRatio(hash);
  const w = Math.round(ratio > 1 ? 32 : 32 * ratio);
  const h = Math.round(ratio > 1 ? 32 / ratio : 32);
  const rgba = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  const fx: number[] = [];
  const fy: number[] = [];
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      let l = lDc;
      let p = pDc;
      let q = qDc;
      let a = aDc;

      for (let cx = 0, n = Math.max(lx, hasAlpha ? 5 : 3); cx < n; cx++) fx[cx] = Math.cos((Math.PI / w) * (x + 0.5) * cx);
      for (let cy = 0, n = Math.max(ly, hasAlpha ? 5 : 3); cy < n; cy++) fy[cy] = Math.cos((Math.PI / h) * (y + 0.5) * cy);

      for (let cy = 0, j = 0; cy < ly; cy++) {
        for (let cx = cy ? 0 : 1, fy2 = (fy[cy] ?? 0) * 2; cx * ly < lx * (ly - cy); cx++, j++) l += (lAc[j] ?? 0) * (fx[cx] ?? 0) * fy2;
      }
      for (let cy = 0, j = 0; cy < 3; cy++) {
        for (let cx = cy ? 0 : 1, fy2 = (fy[cy] ?? 0) * 2; cx < 3 - cy; cx++, j++) {
          const f = (fx[cx] ?? 0) * fy2;
          p += (pAc[j] ?? 0) * f;
          q += (qAc[j] ?? 0) * f;
        }
      }
      if (hasAlpha) {
        for (let cy = 0, j = 0; cy < 5; cy++) {
          for (let cx = cy ? 0 : 1, fy2 = (fy[cy] ?? 0) * 2; cx < 5 - cy; cx++, j++) a += (aAc[j] ?? 0) * (fx[cx] ?? 0) * fy2;
        }
      }

      const b = l - (2 / 3) * p;
      const r = (3 * l - b + q) / 2;
      const g = r - q;
      rgba[i] = Math.max(0, 255 * Math.min(1, r));
      rgba[i + 1] = Math.max(0, 255 * Math.min(1, g));
      rgba[i + 2] = Math.max(0, 255 * Math.min(1, b));
      rgba[i + 3] = Math.max(0, 255 * Math.min(1, a));
    }
  }
  return { w, h, rgba };
}

/** The bytes of a base64 hash, or null when it is not one. */
export function thumbHashBytes(base64: string): Uint8Array | null {
  if (!base64) return null;
  try {
    const binary = atob(base64);
    if (binary.length < 5 || binary.length > 64) return null;
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const urlCache = new Map<string, string | null>();
const URL_CACHE_MAX = 2000;

/**
 * A `data:` URL of the blurred placeholder for a base64 hash, or null (no hash, or no canvas). Cached, because a
 * scrolling grid decodes the same hashes again and again.
 */
export function thumbHashDataUrl(base64: string): string | null {
  if (!base64) return null;
  const cached = urlCache.get(base64);
  if (cached !== undefined) {
    urlCache.delete(base64); // re-insert: the oldest entry is the first in the map
    urlCache.set(base64, cached);
    return cached;
  }
  let url: string | null = null;
  const bytes = thumbHashBytes(base64);
  if (bytes && typeof document !== 'undefined') {
    const { w, h, rgba } = decodeThumbHash(bytes);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext('2d');
    if (context) {
      context.putImageData(new ImageData(rgba, w, h), 0, 0);
      url = canvas.toDataURL();
    }
  }
  urlCache.set(base64, url);
  if (urlCache.size > URL_CACHE_MAX) {
    const oldest = urlCache.keys().next().value;
    if (oldest !== undefined) urlCache.delete(oldest);
  }
  return url;
}
