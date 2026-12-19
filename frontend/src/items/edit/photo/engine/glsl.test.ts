/**
 * @file glsl.test.ts
 * @description The generated shader sources: valid float literals, matrices written column-major, the constants of color.ts and pixel.ts baked in, and every pass declaring the uniforms gpuRender.ts sets.
 */
import { describe, expect, it } from 'vitest';
import { M709_TO_2020 } from './color';
import { glslFloat, glslMat, shaderSources } from './glsl';
import { glowShaderSources } from './glslGlow';
import { localShaderSources } from './glslLocal';

describe('glsl', () => {
  it('writes float literals GLSL accepts', () => {
    expect(glslFloat(1)).toBe('1.0');
    expect(glslFloat(-2)).toBe('-2.0');
    expect(glslFloat(0.5)).toMatch(/^0\.5/);
    expect(glslFloat(1e-12)).toMatch(/^1\.0*e-12$/);
    expect(Number(glslFloat(Math.PI))).toBeCloseTo(Math.PI, 8);
  });

  it('transposes row-major matrices into mat3 columns', () => {
    const m = glslMat([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(m).toBe('mat3(1.0, 4.0, 7.0, 2.0, 5.0, 8.0, 3.0, 6.0, 9.0)');
  });

  it('bakes the working-space matrices into every colour pass', () => {
    const sources = shaderSources();
    for (const pass of ['developA', 'developB', 'finish', 'output'] as const) {
      expect(sources[pass]).toContain(`const mat3 M709_TO_2020 = ${glslMat(M709_TO_2020)};`);
      expect(sources[pass].startsWith('#version 300 es')).toBe(true);
    }
  });

  it('declares the uniforms the renderer sets', () => {
    const s = shaderSources();
    const l = localShaderSources();
    for (const u of ['u_tgt', 'u_from', 'u_ring[24]', 'u_spot', 'u_off']) expect(l.heal).toContain(u);
    for (const u of ['u_masks', 'u_brush0', 'u_brush1', 'u_count', 'u_overlay']) expect(l.local).toContain(u);
    for (const u of ['u_haze', 'u_dehaze', 'u_air']) expect(s.developA).toContain(u);
    for (const u of ['u_src', 'u_hal', 'u_wb', 'u_exposure', 'u_lookAmount', 'u_bandH', 'u_monoW']) expect(s.developA).toContain(u);
    for (const u of ['u_coeffs', 'u_lut', 'u_tone', 'u_mixH', 'u_gS', 'u_gG', 'u_gLum', 'u_pivot', 'u_blend', 'u_bwOn', 'u_bw[8]', 'u_detail']) expect(s.developB).toContain(u);
    for (const u of ['u_map', 'u_vignette', 'u_grain', 'u_cells', 'u_rough', 'u_grainColor', 'u_seed']) expect(s.finish).toContain(u);
    for (const u of ['u_bloomOn', 'u_halOn', 'u_glow0', 'u_glow3', 'u_glowScale[4]', 'u_bloomAmount', 'u_bloomTint', 'u_halAmount', 'u_halTint']) expect(s.developA).toContain(u);
    const g = glowShaderSources();
    for (const u of ['u_src', 'u_haze', 'u_srcSizeI', 'u_grid', 'u_toWork', 'u_wb', 'u_exposure', 'u_dehaze', 'u_air', 'u_mode', 'u_threshold']) expect(g.glowGrid).toContain(u);
    expect(g.glowReduce).toContain('u_in');
    for (const u of ['u_in', 'u_dir', 'u_radius', 'u_kernel[17]']) expect(g.glowBlur).toContain(u);
    for (const u of ['u_sharpen', 'u_clipping', 'u_flipHeight']) expect(s.output).toContain(u);
    expect(s.blur).toContain('u_kernel[65]');
  });

  it('keeps braces balanced in every pass', () => {
    for (const source of [...Object.values(shaderSources()), ...Object.values(localShaderSources()), ...Object.values(glowShaderSources())]) {
      expect(source.split('{').length).toBe(source.split('}').length);
      expect(source.split('(').length).toBe(source.split(')').length);
    }
  });
});
