/**
 * @file recipeV3.test.ts
 * @description Recipes of format 3 render as they did before halation, bloom and colour grain arrived (format 4): a recipe with every global control moved and four film looks as the editor wrote them then (Portra 400, CineStill 800T, Velvia 50, Tri-X 400), read through the migration, render every fixture to exactly the pixels of the engine before (v3Renders.json holds the recipes and FNV-1a hashes of their renders).
 */
import { describe, expect, it } from 'vitest';
import { analysisImage, computeMaps } from './analysis';
import { renderCpu } from './cpuRender';
import { hueRamp, sceneImage, SCENES } from './fixtures';
import { frameOf } from './geometry';
import { paramsOf } from './params';
import { migrateRecipe, readRecipe, RECIPE_VERSION } from './recipe';
import V3 from './v3Renders.json';

const fixtures = [...SCENES.map((s) => sceneImage(s)), hueRamp()];

function fnv(data: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ (data[i] ?? 0), 0x01000193) >>> 0;
  return h.toString(16);
}

describe('a version 3 recipe', () => {
  const recipes = V3.recipes as Record<string, unknown>;
  const hashes = V3.hashes as Record<string, string[]>;

  it('migrates to the current format with the new effects off', () => {
    for (const raw of Object.values(recipes)) {
      expect(migrateRecipe(raw).v).toBe(RECIPE_VERSION);
      const r = readRecipe(raw);
      expect(r.effects).toMatchObject({ grainColor: 0, halation: 0, bloom: 0, halationRadius: 50, halationThreshold: 60, halationColor: 30, bloomRadius: 50, bloomWarmth: 0 });
    }
  });

  for (const name of Object.keys(recipes)) {
    it(`renders exactly as before: ${name}`, () => {
      const r = readRecipe(recipes[name]);
      const got = fixtures.map((src) => {
        const P = paramsOf(r, 99);
        const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
        return fnv(renderCpu(src, frameOf(r.geometry, src.w, src.h), maps, P));
      });
      expect(got).toEqual(hashes[name]);
    });
  }
});
