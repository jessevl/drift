/**
 * @file usePickers.ts
 * @description The editor's clicks on the photo that read it: the white balance eyedropper (the click's spot in the source becomes neutral) and a colour range's eyedropper (the OkLab colour of the 5 × 5 average of the edited picture under the pointer), and the Auto buttons for light and white balance.
 * Used by: the photo editor.
 */
import type { RefObject } from 'react';
import { autoTone } from './engine/autoTone';
import { SPACES } from './engine/color';
import { frameOf, mapPoint } from './engine/geometry';
import { decode, oklab } from './engine/pixel';
import type { Recipe } from './engine/recipe';
import { autoWhiteBalance, pickWhiteBalance } from './engine/whiteBalance';
import type { Change } from './controls';
import { updateComponent, type LocalTools } from './localTools';
import type { PhotoSession } from './session';

interface PickerInput {
  session: PhotoSession | null;
  recipe: Recipe;
  /** The recipe on screen (the crop shows uncropped while cropping). */
  shown: Recipe;
  cropping: boolean;
  change: Change;
  canvas: RefObject<HTMLCanvasElement | null>;
  tools: LocalTools;
}

export function usePickers({ session, recipe, shown, cropping, change, canvas, tools }: PickerInput) {
  const autoWb = () => session && change({ ...recipe, color: { ...recipe.color, ...autoWhiteBalance(session.analysis) } });
  const autoLight = () => session && change({ ...recipe, light: autoTone(session.analysis, recipe.color) });

  const pickColor = (clientX: number, clientY: number) => {
    const el = canvas.current;
    const m = tools.selection.mask;
    const mask = m !== null ? recipe.masks[m] : undefined;
    if (!el || m === null || !mask) return;
    const rect = el.getBoundingClientRect();
    const x = Math.round(((clientX - rect.left) / rect.width) * el.width);
    const y = Math.round(((clientY - rect.top) / rect.height) * el.height);
    const px = el.getContext('2d')?.getImageData(Math.max(0, x - 2), Math.max(0, y - 2), 5, 5).data;
    if (!px) return;
    const sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) {
      const c = decode(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0, SPACES[session?.space ?? 'srgb'].toWork);
      for (let k = 0; k < 3; k++) sum[k] = (sum[k] ?? 0) + (c[k] ?? 0) / (px.length / 4);
    }
    const [l, a, b] = oklab([sum[0] ?? 0, sum[1] ?? 0, sum[2] ?? 0]);
    const ci = tools.selection.component !== null && tools.selection.component < mask.components.length ? tools.selection.component : mask.components.length - 1;
    change(updateComponent(recipe, m, ci, (c) => (c.kind === 'color' ? { ...c, l, a, b } : c)));
  };

  /** The white balance eyedropper; true when the click was used. */
  const pickNeutral = (clientX: number, clientY: number): boolean => {
    const el = canvas.current;
    if (!session || !el) return false;
    const rect = el.getBoundingClientRect();
    const g = cropping ? { ...shown.geometry, crop: { x: 0, y: 0, w: 1, h: 1 } } : shown.geometry;
    const frame = frameOf(g, session.proxy.w, session.proxy.h);
    const [sx, sy] = mapPoint(frame, ((clientX - rect.left) / rect.width) * frame.outW, ((clientY - rect.top) / rect.height) * frame.outH);
    change({ ...recipe, color: { ...recipe.color, ...pickWhiteBalance(session.proxy, sx - 0.5, sy - 0.5, session.space) } });
    return true;
  };

  return { autoWb, autoLight, pickColor, pickNeutral };
}
