/**
 * @file legacyLooks.test.ts
 * @description Old recipes render as they did: each of the nine legacy looks at 100% (grain on), and a version 2 recipe with colour grading (its balance now turned round by the migration) and grain, render every fixture to exactly the pixels of the engine before the looks were replaced (commit 56926dfe). legacyRenders.json holds FNV-1a hashes of those renders.
 */
import { describe, expect, it } from 'vitest';
import { analysisImage, computeMaps } from './analysis';
import { renderCpu } from './cpuRender';
import { hueRamp, sceneImage, SCENES } from './fixtures';
import { frameOf } from './geometry';
import { renderLook } from './guardrails';
import { LEGACY_LOOKS } from './legacyLooks';
import RENDERS from './legacyRenders.json';
import { paramsOf } from './params';
import { readRecipe } from './recipe';

const fixtures = [...SCENES.map((s) => sceneImage(s)), hueRamp()];

function fnv(data: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ (data[i] ?? 0), 0x01000193) >>> 0;
  return h.toString(16);
}

describe('legacy looks', () => {
  const expected = RENDERS.looks as Record<string, string[]>;
  it('are the nine of the first release', () => {
    expect(LEGACY_LOOKS.map((l) => l.id).sort()).toEqual(Object.keys(expected).sort());
  });

  for (const look of LEGACY_LOOKS) {
    it(`${look.name} renders exactly as before`, () => {
      expect(fixtures.map((f) => fnv(renderLook(f, look.id, true)))).toEqual(expected[look.id]);
    });
  }
});

describe('a version 2 recipe', () => {
  it('renders as before with colour grading and grain', () => {
    const r = readRecipe({ v: 2, light: { contrast: 20 }, color: { saturation: 10 }, grading: { shadows: { h: 220, c: 30 }, midtones: { h: 90, c: 15 }, highlights: { h: 60, c: 20 }, balance: 40 }, effects: { grain: 50 } });
    const hashes = fixtures.map((src) => {
      const P = paramsOf(r, 99);
      const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
      return fnv(renderCpu(src, frameOf(r.geometry, src.w, src.h), maps, P));
    });
    expect(hashes).toEqual(RENDERS.v2Grading);
  });
});
