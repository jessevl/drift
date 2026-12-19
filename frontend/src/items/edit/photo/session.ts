/**
 * @file session.ts
 * @description One photo opened for editing: the server's answer (current version, recipe, base version), the base original decoded upright at full size (a Display P3 original keeps its P3 values and its profile, so the edit is made and saved in P3; anything else is converted to sRGB), the screen proxy (at most PROXY_PIXELS) as RGBA pixels, and the analysis copy every render shares. Saving renders the full size in the worker and uploads it with the recipe; an untouched recipe on an edited photo reverts it instead.
 * Used by: the photo editor and the paste-edits queue.
 */
import { fetchEditSource, fetchImageEdit, revertImageEdit, saveImageEdit, type ImageEditInfo, type SavedEdit } from '@/api/imageEditApi';
import { analysisImage, type LinearImage } from './engine/analysis';
import type { PictureSpace } from './engine/color';
import { isDisplayP3, readIcc } from './engine/icc';
import { healCpu, spotsPx } from './engine/heal';
import type { HealSpot } from './engine/local';
import type { Rgba8 } from './engine/cpuRender';
import { outputMime } from './engine/exportRender';
import { seedOf } from './engine/params';
import { isIdentity, readRecipe, type Recipe } from './engine/recipe';
import type { RenderClient } from './engine/renderClient';

/** The screen proxy's size: about 2 MP keeps a slider drag at 60 frames per second on a laptop GPU. */
export const PROXY_PIXELS = 2_000_000;

export interface PhotoSession {
  itemId: string;
  info: ImageEditInfo;
  /** The base original, upright, at full size. */
  bitmap: ImageBitmap;
  proxy: Rgba8;
  analysis: LinearImage;
  /** The recipe the photo carries now (the default for an original). */
  recipe: Recipe;
  /** The grain's seed, from the item id, so a photo's grain never changes between renders. */
  seed: number;
  /** The space the pixels are in and the edit is saved in, and for P3 the original's profile, written into the save. */
  space: PictureSpace;
  icc: Uint8Array | null;
}

/** How much of a file's start is read for its colour profile (it sits in the headers). */
const HEAD_BYTES = 512 * 1024;

/** A browser-decoded original's space: Display P3 when its profile says so, else sRGB (the browser converts to it). */
async function spaceOf(blob: Blob, browser: boolean): Promise<{ space: PictureSpace; icc: Uint8Array | null }> {
  if (!browser) return { space: 'srgb', icc: null };
  const icc = await readIcc(new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer())).catch(() => null);
  return icc && isDisplayP3(icc) ? { space: 'display-p3', icc } : { space: 'srgb', icc: null };
}

/** Pixels of a picture at a size, read back through a 2D canvas. */
export function pixelsOf(source: CanvasImageSource, w: number, h: number): Rgba8 {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('No 2D canvas in this browser');
  ctx.drawImage(source, 0, 0, w, h);
  return { w, h, data: ctx.getImageData(0, 0, w, h).data };
}

/** The proxy size of a w × h picture. */
export function proxySize(w: number, h: number, budget = PROXY_PIXELS): [number, number] {
  const scale = Math.min(1, Math.sqrt(budget / (w * h)));
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

/** Opens a photo: the edit info, the base pixels (decoded upright, EXIF orientation applied) and the proxy. */
export async function openSession(itemId: string, signal?: AbortSignal): Promise<PhotoSession> {
  const info = await fetchImageEdit(itemId);
  const blob = await fetchEditSource(itemId, info.base.version, signal);
  const { space, icc } = await spaceOf(blob, info.base.browser);
  // A P3 original is decoded without conversion: its P3 values enter the engine, which knows their primaries.
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: space === 'srgb' ? 'default' : 'none' });
  const [pw, ph] = proxySize(bitmap.width, bitmap.height);
  const small = pw === bitmap.width ? bitmap : await createImageBitmap(bitmap, { resizeWidth: pw, resizeHeight: ph, resizeQuality: 'high' });
  const proxy = pixelsOf(small, pw, ph);
  if (small !== bitmap) small.close();
  return {
    itemId,
    info,
    bitmap,
    proxy,
    analysis: analysisImage(proxy.data, proxy.w, proxy.h, space),
    recipe: readRecipe(info.edit?.recipe ?? {}),
    seed: seedOf(itemId),
    space,
    icc,
  };
}

/**
 * The analysis copy for a recipe's heal spots: made from the healed proxy, so the tone and clarity bases (and dehaze)
 * see the picture without what the spots removed. The plain analysis when there are no spots.
 */
export function analysisFor(session: PhotoSession, heal: HealSpot[]): LinearImage {
  if (heal.length === 0) return session.analysis;
  const healed = healCpu(session.proxy, spotsPx(heal, session.proxy.w, session.proxy.h));
  return analysisImage(healed.data, healed.w, healed.h, session.space);
}

/** The largest recipe the server stores (backend/internal/imageedit, maxRecipe), in bytes of JSON. */
const MAX_RECIPE_BYTES = 192 * 1024;

/** A save refused before rendering because the recipe is over MAX_RECIPE_BYTES (a great many brush strokes). */
export class RecipeTooLarge extends Error {
  constructor() {
    super('The edit is too large to save');
  }
}

/** What Quick Look needs to show the photo as it is after a save or a revert. */
export interface SavedPhoto {
  version: string;
  name: string;
  mime: string;
}

export type SaveResult = { status: 'saved'; saved: SavedEdit } | { status: 'unchanged' };

/** Saves the recipe: renders the full size in the worker and uploads it as a new version (or reverts, for an untouched recipe on an edit). */
export async function saveSession(session: PhotoSession, recipe: Recipe, client: RenderClient, onProgress?: (done: number) => void): Promise<SaveResult> {
  if (isIdentity(recipe)) {
    if (!session.info.edit) return { status: 'unchanged' };
    return { status: 'saved', saved: await revertImageEdit(session.itemId, session.info.version) };
  }
  if (new TextEncoder().encode(JSON.stringify(recipe)).length > MAX_RECIPE_BYTES) throw new RecipeTooLarge();
  const bitmap = await createImageBitmap(session.bitmap);
  const file = await client.export({ bitmap, recipe, seed: session.seed, analysis: analysisFor(session, recipe.heal), mime: outputMime(session.info.base.mime), space: session.space, icc: session.icc }, onProgress);
  return { status: 'saved', saved: await saveImageEdit(session.itemId, { version: session.info.version, base: session.info.base.version, recipe, file }) };
}

/** "Revert to original": a version that is the base original again. */
export async function revertSession(session: PhotoSession): Promise<SavedEdit> {
  return revertImageEdit(session.itemId, session.info.version);
}
