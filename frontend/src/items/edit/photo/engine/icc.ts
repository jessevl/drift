/**
 * @file icc.ts
 * @description The colour profile of a picture: read from a JPEG (APP2 ICC_PROFILE segments), WebP (ICCP chunk) or PNG (iCCP chunk), told apart as Display P3 (its colorants and its sRGB transfer curve), and written into a saved JPEG, WebP or PNG in place of whatever profile the browser's encoder put there. A P3 original keeps its own profile bytes on the way out.
 * Used by: the editor's session (open: is the original P3?) and the export (save: write the profile).
 */

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const u16be = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32be = (b: Uint8Array, at: number) => (((b[at] ?? 0) << 24) | ((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0)) >>> 0;
const u32le = (b: Uint8Array, at: number) => ((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16) | ((b[at + 3] ?? 0) << 24)) >>> 0;
const s15 = (b: Uint8Array, at: number) => (u32be(b, at) | 0) / 65536;

const JPEG_ICC = 'ICC_PROFILE\0';

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The JPEG's header segments, up to the scan: [marker, start, end] (start at 0xFF). */
function jpegSegments(b: Uint8Array): [number, number, number][] {
  const out: [number, number, number][] = [];
  let pos = 2;
  while (pos + 4 <= b.length && b[pos] === 0xff) {
    const marker = b[pos + 1] ?? 0;
    if (marker === 0xda || marker === 0xd9) break;
    const end = pos + 2 + u16be(b, pos + 2);
    if (end > b.length) break;
    out.push([marker, pos, end]);
    pos = end;
  }
  return out;
}

/** RIFF or PNG chunks: [fourCC, data start, data end, chunk end]. */
function webpChunks(b: Uint8Array): [string, number, number, number][] {
  const out: [string, number, number, number][] = [];
  for (let pos = 12; pos + 8 <= b.length; ) {
    const size = u32le(b, pos + 4);
    const end = pos + 8 + size;
    if (end > b.length) break;
    out.push([ascii(b, pos, 4), pos + 8, end, end + (size % 2)]);
    pos = end + (size % 2);
  }
  return out;
}

function pngChunks(b: Uint8Array): [string, number, number, number][] {
  const out: [string, number, number, number][] = [];
  for (let pos = 8; pos + 12 <= b.length; ) {
    const size = u32be(b, pos);
    const end = pos + 8 + size;
    if (end + 4 > b.length) break;
    out.push([ascii(b, pos + 4, 4), pos + 8, end, end + 4]);
    pos = end + 4;
  }
  return out;
}

const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
const isWebp = (b: Uint8Array) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP';
const isPng = (b: Uint8Array) => b[0] === 0x89 && ascii(b, 1, 3) === 'PNG';

/** The embedded colour profile, or null. Reads only the file's headers. */
export async function readIcc(b: Uint8Array): Promise<Uint8Array | null> {
  if (isJpeg(b)) {
    const parts: [number, Uint8Array][] = [];
    for (const [marker, start, end] of jpegSegments(b)) {
      if (marker === 0xe2 && ascii(b, start + 4, 12) === JPEG_ICC) parts.push([b[start + 16] ?? 0, b.subarray(start + 18, end)]);
    }
    if (parts.length === 0) return null;
    parts.sort((x, y) => x[0] - y[0]);
    const out = new Uint8Array(parts.reduce((n, [, p]) => n + p.length, 0));
    let at = 0;
    for (const [, p] of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
  if (isWebp(b)) {
    const icc = webpChunks(b).find(([cc]) => cc === 'ICCP');
    return icc ? b.slice(icc[1], icc[2]) : null;
  }
  if (isPng(b)) {
    const chunk = pngChunks(b).find(([cc]) => cc === 'iCCP');
    if (!chunk) return null;
    const data = b.subarray(chunk[1], chunk[2]);
    const nul = data.indexOf(0);
    return nul < 0 ? null : inflate(data.subarray(nul + 2)).catch(() => null);
  }
  return null;
}

/** Display P3's colorants (D50, as profiles store them). */
const P3_COLORANTS = { rXYZ: [0.5151, 0.2412, -0.0011], gXYZ: [0.292, 0.6922, 0.0419], bXYZ: [0.1571, 0.0666, 0.7841] } as const;

/** A tag's data: [offset, size] by signature. */
function tags(icc: Uint8Array): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  const count = u32be(icc, 128);
  for (let i = 0; i < count && 132 + i * 12 + 12 <= icc.length; i++) {
    const at = 132 + i * 12;
    out.set(ascii(icc, at, 4), [u32be(icc, at + 4), u32be(icc, at + 8)]);
  }
  return out;
}

/** Whether a tone curve tag is the sRGB curve (parametric type 3, or a table that passes through its midpoint). */
function srgbCurve(icc: Uint8Array, [at, size]: [number, number]): boolean {
  const type = ascii(icc, at, 4);
  if (type === 'para') return u16be(icc, at + 8) >= 3 && Math.abs(s15(icc, at + 12) - 2.4) < 0.05;
  if (type === 'curv') {
    const n = u32be(icc, at + 8);
    if (n < 16 || at + 12 + n * 2 > icc.length || size < 12 + n * 2) return false;
    const mid = u16be(icc, at + 12 + Math.floor((n - 1) / 2) * 2) / 65535;
    return Math.abs(mid - 0.214) < 0.01;
  }
  return false;
}

/** Whether a profile is Display P3: P3 colorants and the sRGB transfer curve. Anything else is converted to sRGB. */
export function isDisplayP3(icc: Uint8Array): boolean {
  if (icc.length < 132 || ascii(icc, 36, 4) !== 'acsp') return false;
  const t = tags(icc);
  for (const [sig, want] of Object.entries(P3_COLORANTS)) {
    const tag = t.get(sig);
    if (!tag || ascii(icc, tag[0], 4) !== 'XYZ ') return false;
    for (let k = 0; k < 3; k++) if (Math.abs(s15(icc, tag[0] + 8 + k * 4) - (want[k] ?? 0)) > 0.006) return false;
  }
  const trc = t.get('rTRC');
  return trc !== undefined && srgbCurve(icc, trc);
}

const be32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const le32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concat(parts: (Uint8Array | number[])[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function jpegWith(b: Uint8Array, icc: Uint8Array): Uint8Array {
  const segments = jpegSegments(b);
  const chunks: number[][] = [];
  const max = 65533 - 16;
  const total = Math.ceil(icc.length / max);
  for (let i = 0; i < total; i++) {
    const part = icc.subarray(i * max, (i + 1) * max);
    const length = part.length + 2 + 14;
    chunks.push([0xff, 0xe2, length >> 8, length & 255, ...Array.from(JPEG_ICC, (c) => c.charCodeAt(0)), i + 1, total, ...part]);
  }
  const out: (Uint8Array | number[])[] = [b.subarray(0, 2)];
  let inserted = false;
  let end = 2;
  for (const [marker, start, stop] of segments) {
    // The profile goes after a leading JFIF (APP0); any profile the encoder wrote is dropped.
    if (!inserted && marker !== 0xe0) {
      out.push(...chunks);
      inserted = true;
    }
    if (!(marker === 0xe2 && ascii(b, start + 4, 12) === JPEG_ICC)) out.push(b.subarray(start, stop));
    end = stop;
  }
  if (!inserted) out.push(...chunks);
  out.push(b.subarray(end));
  return concat(out);
}

/** The size of a simple WebP's canvas, from its VP8 or VP8L bitstream. */
function webpSize(b: Uint8Array, fourCC: string, at: number): [number, number, boolean] | null {
  if (fourCC === 'VP8 ') return [((b[at + 6] ?? 0) | ((b[at + 7] ?? 0) << 8)) & 0x3fff, ((b[at + 8] ?? 0) | ((b[at + 9] ?? 0) << 8)) & 0x3fff, false];
  if (fourCC === 'VP8L') {
    const bits = u32le(b, at + 1);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1, ((bits >>> 28) & 1) === 1];
  }
  return null;
}

function webpWith(b: Uint8Array, icc: Uint8Array): Uint8Array {
  const chunks = webpChunks(b);
  const first = chunks[0];
  if (!first) return b;
  let vp8x: Uint8Array;
  if (first[0] === 'VP8X') vp8x = b.slice(first[1], first[2]);
  else {
    const size = webpSize(b, first[0], first[1]);
    if (!size) return b;
    const [w, h, alpha] = size;
    vp8x = new Uint8Array(10);
    vp8x[0] = alpha ? 0x10 : 0;
    vp8x.set([(w - 1) & 255, ((w - 1) >> 8) & 255, ((w - 1) >> 16) & 255, (h - 1) & 255, ((h - 1) >> 8) & 255, ((h - 1) >> 16) & 255], 4);
  }
  vp8x[0] = (vp8x[0] ?? 0) | 0x20;
  const chunk = (cc: string, data: Uint8Array) => concat([Array.from(cc, (c) => c.charCodeAt(0)), le32(data.length), data, data.length % 2 ? [0] : []]);
  const body = [Uint8Array.from([0x57, 0x45, 0x42, 0x50]), chunk('VP8X', vp8x), chunk('ICCP', icc)];
  for (const [cc, start, , stop] of chunks) if (cc !== 'VP8X' && cc !== 'ICCP') body.push(b.subarray(start - 8, stop));
  const rest = concat(body);
  return concat([Array.from('RIFF', (c) => c.charCodeAt(0)), le32(rest.length), rest]);
}

async function pngWith(b: Uint8Array, icc: Uint8Array): Promise<Uint8Array> {
  const data = concat([Array.from('Display P3', (c) => c.charCodeAt(0)), [0, 0], await deflate(icc)]);
  const typed = concat([Array.from('iCCP', (c) => c.charCodeAt(0)), data]);
  const iccp = concat([be32(data.length), typed, be32(crc32(typed))]);
  const out: Uint8Array[] = [b.subarray(0, 8)];
  for (const [cc, start, , stop] of pngChunks(b)) {
    // A profile replaces the sRGB, gamma and chromaticity chunks; it must come before the image data.
    if (cc === 'iCCP' || cc === 'sRGB' || cc === 'gAMA' || cc === 'cHRM') continue;
    out.push(b.subarray(start - 8, stop));
    if (cc === 'IHDR') out.push(iccp);
  }
  return concat(out);
}

/** The encoded picture with this colour profile in place of the encoder's. */
export async function embedIcc(blob: Blob, icc: Uint8Array): Promise<Blob> {
  const b = new Uint8Array(await blob.arrayBuffer());
  const out = isJpeg(b) ? jpegWith(b, icc) : isWebp(b) ? webpWith(b, icc) : isPng(b) ? await pngWith(b, icc) : b;
  return new Blob([out as BlobPart], { type: blob.type });
}
