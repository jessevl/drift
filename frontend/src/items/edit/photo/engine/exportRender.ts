/**
 * @file exportRender.ts
 * @description The full-size render of a save: heal and clone spots first, each on the patches around its target and its source (sized to its radius and rim, wherever on the picture the source is), then the output in tiles (2048 pixels square with half-float intermediates, 1448 with full floats, so both hold the same GPU memory), each developed from its source footprint (with the blur's overlap; masks and dehaze are evaluated per pixel from vector shapes and analysis maps, so they need none), on WebGL2 when the device has float render targets and on the CPU reference otherwise, the glows of the whole picture made once (their grid read a band of rows at a time) and sampled by every tile, then encoded as JPEG (quality 92), WebP or PNG. Runs in the render worker; tiles never hold more than a few tens of megabytes on the GPU.
 * Used by: render.worker.ts.
 */
import { computeMaps, type LinearImage, type Maps } from './analysis';
import type { PictureSpace } from './color';
import { footprint, footprintMargin, gaussianKernel, glowOn, grow, renderCpu, scenePixel, type Rect } from './cpuRender';
import { frameOf } from './geometry';
import { GlowGridBuilder, glowMaps, type GlowGrid } from './glow';
import { GpuRenderer } from './gpuRender';
import { healRect, spotsPx, type Patch } from './heal';
import { embedIcc } from './icc';
import { paramsOf, type Params } from './params';
import type { Recipe } from './recipe';

export const TILE = 2048;
/** Full-float tiles take twice the bytes per pixel, so they cover half the area: the GPU memory of an export stays the same. */
const TILE_FULL = 1448;
export const JPEG_QUALITY = 0.92;

export interface ExportRequest {
  bitmap: ImageBitmap;
  recipe: Recipe;
  seed: number;
  analysis: LinearImage;
  /** The type to encode: image/jpeg, image/webp or image/png. */
  mime: string;
  /** The picture's space; a P3 picture is encoded from a P3 canvas and gets its original's profile. */
  space: PictureSpace;
  icc: Uint8Array | null;
}

/** The output's tiles, row by row. */
export function tilesOf(w: number, h: number, size = TILE): Rect[] {
  const tiles: Rect[] = [];
  for (let y = 0; y < h; y += size) for (let x = 0; x < w; x += size) tiles.push({ x, y, w: Math.min(size, w - x), h: Math.min(size, h - y) });
  return tiles;
}

/**
 * The picture with its heal spots applied, one after the other, each from the patches its rectangle reads; the same
 * bitmap when there are none. The GPU heals when it can, the CPU reference otherwise.
 */
async function healed(bitmap: ImageBitmap, recipe: Recipe, gpu: GpuRenderer | null): Promise<ImageBitmap | OffscreenCanvas> {
  const W = bitmap.width;
  const H = bitmap.height;
  const spots = spotsPx(recipe.heal, W, H);
  if (spots.length === 0) return bitmap;
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D canvas in this browser');
  ctx.drawImage(bitmap, 0, 0);
  const patch = (r: Rect): Patch => ({ x: r.x, y: r.y, img: { w: r.w, h: r.h, data: ctx.getImageData(r.x, r.y, r.w, r.h).data } });
  for (const s of spots) {
    const tgt = patch(s.read);
    const from = patch(s.readFrom);
    const px = gpu ? gpu.healPatch(s, tgt, from, [W, H]) : healRect(s, tgt, from, W, H);
    ctx.putImageData(new ImageData(Uint8ClampedArray.from(px), s.rect.w, s.rect.h), s.rect.x, s.rect.y);
  }
  return canvas;
}

/** Rows of the picture read at a time for the glow grid (a band of a 6000-pixel-wide picture is 6 MB). */
const GLOW_BAND = 256;

/**
 * The glow grid of the whole (healed) picture, read a band of rows at a time: every tile samples the same glows, so
 * the tiles join without seams and the glow matches the screen proxy's.
 */
function glowGridOf(bitmap: ImageBitmap | OffscreenCanvas, maps: Maps, P: Params, space: PictureSpace): GlowGrid {
  const W = bitmap.width;
  const H = bitmap.height;
  const band = new OffscreenCanvas(W, GLOW_BAND).getContext('2d', { colorSpace: space, willReadFrequently: true });
  if (!band) throw new Error('No 2D canvas in this browser');
  const builder = new GlowGridBuilder(W, H, P);
  for (let y0 = 0; y0 < H; y0 += GLOW_BAND) {
    const rows = Math.min(GLOW_BAND, H - y0);
    band.clearRect(0, 0, W, GLOW_BAND);
    band.drawImage(bitmap, 0, y0, W, rows, 0, 0, W, rows);
    builder.add(y0, rows, scenePixel(band.getImageData(0, 0, W, rows, { colorSpace: space }).data, W, H, y0, maps, P));
  }
  return builder.done();
}

/** Renders and encodes the full-size picture. `onProgress` gets the fraction of tiles done. */
export async function renderExport(req: ExportRequest, onProgress: (done: number) => void = () => undefined): Promise<Blob> {
  const { recipe } = req;
  const W = req.bitmap.width;
  const H = req.bitmap.height;
  // The spots are applied to the whole picture once, so every tile renders without them.
  const P = { ...paramsOf(recipe, req.seed, req.space), heal: [] };
  const maps = computeMaps(req.analysis, P);
  const frame = frameOf(recipe.geometry, W, H);
  const out = new OffscreenCanvas(frame.outW, frame.outH);
  const ctx = out.getContext('2d', { colorSpace: req.space });
  if (!ctx) throw new Error('No 2D canvas in this browser');
  const gpu = GpuRenderer.create(new OffscreenCanvas(1, 1), 'export');
  const bitmap = await healed(req.bitmap, recipe, gpu);
  const margin = footprintMargin(gaussianKernel(Math.max(W, H)));
  const glowGrid = glowOn(P) ? glowGridOf(bitmap, maps, P, req.space) : undefined;
  const glow = glowGrid ? glowMaps(glowGrid, P, W, H) : undefined;
  let full: { w: number; h: number; data: Uint8ClampedArray } | null = null;
  const tiles = tilesOf(frame.outW, frame.outH, gpu?.fullPrecision ? TILE_FULL : TILE);
  try {
    for (const [i, tile] of tiles.entries()) {
      let pixels: Uint8Array | Uint8ClampedArray | null = null;
      if (gpu) {
        const fp = footprint(frame, grow(tile, frame.outW, frame.outH), W, H, margin);
        const part = await createImageBitmap(bitmap, fp.x, fp.y, fp.w, fp.h, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        gpu.setSource(part, [fp.x, fp.y], [W, H]);
        part.close();
        pixels = gpu.render(frame, maps, P, { out: tile, glowGrid });
      }
      if (!pixels) {
        if (!full) {
          const whole = new OffscreenCanvas(W, H).getContext('2d');
          if (!whole) throw new Error('No 2D canvas in this browser');
          whole.drawImage(bitmap, 0, 0);
          full = { w: W, h: H, data: whole.getImageData(0, 0, W, H).data };
        }
        pixels = renderCpu(full, frame, maps, P, { out: tile, glow });
      }
      ctx.putImageData(new ImageData(Uint8ClampedArray.from(pixels), tile.w, tile.h, { colorSpace: req.space }), tile.x, tile.y);
      onProgress((i + 1) / tiles.length);
    }
  } finally {
    gpu?.dispose();
  }
  let blob = await out.convertToBlob({ type: req.mime, quality: JPEG_QUALITY });
  // A browser that cannot write the asked type hands back a PNG; JPEG is the safe choice then.
  if (blob.type !== req.mime && req.mime !== 'image/jpeg') blob = await out.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
  // A P3 save carries the original's own profile; an sRGB one stays as the encoder wrote it.
  return req.icc ? embedIcc(blob, req.icc) : blob;
}

/** The type an edit of a picture of `mime` is saved as: its own for JPEG, PNG and WebP, JPEG for everything else (HEIC, AVIF, raw…). */
export function outputMime(mime: string): string {
  return mime === 'image/png' || mime === 'image/webp' ? mime : 'image/jpeg';
}
