/**
 * @file looksSheet.test.ts
 * @description Builds the looks' contact sheet at the guardrail tests' size and checks it holds every offered look (film and creative) on every fixture and the dusk street, each within its own limits, the bold ones labelled Vivid and the film-character effects named, and every retired look with the look it was retired for. With LOOKS_SHEET_OUT set (`make looks-sheet`), it also writes the sheet there for review.
 */
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { hueRamp, nightImage, sceneImage, SCENES } from './fixtures';
import { LOOKS, RETIRED_LOOKS } from './looks';
import { looksSheetHtml, type SheetFixture } from './looksSheet';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A minimal PNG encoder (8-bit RGBA, no filtering) for the sheet's pictures. */
function pngDataUrl(pixels: Uint8ClampedArray, w: number, h: number): string {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(pixels.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc32(new Uint8Array(out.subarray(4, 8 + data.length))), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

/** The fixtures at the guardrail tests' size, where each look's limits were measured (clipping depends on the size), and the night street for the glows. */
function fixtures(): SheetFixture[] {
  return [
    { name: 'Dusk street (glows; no guardrails)', image: nightImage(240, 160), skin: false, showcase: true },
    ...SCENES.map((s) => ({ name: s.name, image: sceneImage(s), skin: true })),
    { name: 'Hue ramp', image: hueRamp(), skin: false },
  ];
}

describe('looks contact sheet', () => {
  it('shows every look on every fixture, all within their limits', () => {
    const html = looksSheetHtml(fixtures(), pngDataUrl);
    for (const look of [...LOOKS, ...RETIRED_LOOKS]) expect(html.split(`<h3>${look.name}</h3>`).length - 1).toBe(SCENES.length + 2);
    expect(html).toContain('Fixture 1 of 8');
    expect(html).toContain('<h2>Creative</h2>');
    expect(html).toContain('<h2>Retired: no longer offered</h2>');
    expect(html).toContain('Retired for Kodak Portra 400 · ΔE');
    expect(html).toContain('<span class="fx">Halation 60</span>');
    expect(html).toContain('<span class="fx">Grain 60</span>');
    expect(html).not.toContain('class="fail"');
    expect(html).toContain('data:image/png;base64,');
    expect(html.split('>Vivid</span>').length - 1).toBe(LOOKS.filter((l) => l.vivid).length * (SCENES.length + 1));
  }, 120_000);

  const out = process.env.LOOKS_SHEET_OUT;
  it.skipIf(!out)('writes the sheet to LOOKS_SHEET_OUT', () => {
    writeFileSync(out ?? '', looksSheetHtml(fixtures(), pngDataUrl));
  }, 600_000);
});
