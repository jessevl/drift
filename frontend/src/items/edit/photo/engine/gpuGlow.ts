/**
 * @file gpuGlow.ts
 * @description The glows on the GPU (glow.ts's steps with glslGlow.ts's passes): the glow grids made from the whole source texture (the screen proxy) or uploaded from the CPU (a full-size export, whose source is only ever on the GPU a tile at a time), their pyramids and blurs, kept until something they depend on changes. Dragging any slider but exposure, white balance, dehaze and a glow's own radius or threshold reuses them, so the glows cost develop A four bilinear samples a pixel.
 * Used by: gpuRender.ts.
 */
import type { Maps } from './analysis';
import { blurPlan, gridSize, sigmaCells, type GlowGrid } from './glow';
import type { GlowPassName } from './glslGlow';
import type { Params } from './params';

type GL = WebGL2RenderingContext;

export interface GlowTarget {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

/** What the glows need of the renderer: its context, render targets and passes. */
export interface GlowHost {
  gl: GL;
  /** The float format the glow targets use. */
  format: number;
  target(name: string, w: number, h: number, format: number): GlowTarget;
  pass(name: GlowPassName, target: GlowTarget, setup: (u: (name: string) => WebGLUniformLocation | null) => void): void;
  bind(unit: number, tex: WebGLTexture, location: WebGLUniformLocation | null): void;
}

/** A blurred level ready to sample: its texture and the scale from source pixels to its cells. */
export interface GlowTexture {
  tex: WebGLTexture;
  scale: [number, number];
}

/** The four blurred levels develop A samples (bloom's softened picture and highlight glow, halation's core and tail), null when that glow is off. */
export interface GlowTextures {
  bloom: [GlowTexture, GlowTexture] | null;
  halation: [GlowTexture, GlowTexture] | null;
}

/** Where the glow grid comes from: the whole source as a texture (the proxy), or a grid built on the CPU (an export). */
export type GlowInput = { kind: 'texture'; tex: WebGLTexture; version: string; haze: WebGLTexture; maps: Maps } | { kind: 'grid'; grid: GlowGrid };

type Source = 'hal' | 'bloom' | 'bloomHi';
const MODE: Record<Source, number> = { hal: 0, bloom: 1, bloomHi: 2 };

const gridIds = new WeakMap<GlowGrid, number>();
let nextGridId = 1;
const gridId = (g: GlowGrid) => {
  const known = gridIds.get(g);
  if (known) return known;
  gridIds.set(g, nextGridId);
  return nextGridId++;
};

export class GlowGpu {
  /** The key each grid and each blurred level was made for. */
  private readonly made = new Map<string, string>();

  constructor(private readonly host: GlowHost) {}

  /** The blurred glows of P for a W × H source, made again only where an input changed. */
  textures(P: Params, W: number, H: number, input: GlowInput): GlowTextures {
    const [gw, gh] = input.kind === 'grid' ? [input.grid.w, input.grid.h] : gridSize(W, H);
    const scene = input.kind === 'grid' ? `grid${gridId(input.grid)}` : JSON.stringify([input.version, P.wb, P.exposure, P.dehaze, P.dehaze !== 0 ? input.maps.air : 0, P.space.toWork]);
    const level = (src: Source, sigma: number, slot: string, gridKey: string): GlowTexture => {
      const grid = this.grid(src, gw, gh, W, H, P, input, gridKey);
      return this.blur(src, grid, sigmaCells(sigma, gw, gh), slot, gridKey, [gw / W, gh / H]);
    };
    const h = P.halation;
    const b = P.bloom;
    const halKey = h ? `${scene}|${h.threshold}|${h.clip}` : '';
    return {
      bloom: b ? [level('bloom', b.medium, 'm', scene), level('bloomHi', b.wide, 'w', scene)] : null,
      halation: h ? [level('hal', h.core, 'c', halKey), level('hal', h.wide, 'w', halKey)] : null,
    };
  }

  /** The grid of one glow source. */
  private grid(src: Source, gw: number, gh: number, W: number, H: number, P: Params, input: GlowInput, key: string): GlowTarget {
    const { gl, format } = this.host;
    const t = this.host.target(`${src}:0`, gw, gh, format);
    if (this.made.get(`${src}:0`) === key) return t;
    if (input.kind === 'grid') {
      const data = input.grid[src];
      if (!data) throw new Error(`glow grid without ${src}`);
      const rgba = new Float32Array(gw * gh * 4);
      for (let i = 0; i < gw * gh; i++) rgba.set([data[i * 3] ?? 0, data[i * 3 + 1] ?? 0, data[i * 3 + 2] ?? 0, 1], i * 4);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gw, gh, gl.RGBA, gl.FLOAT, rgba);
    } else {
      this.host.pass('glowGrid', t, (u) => {
        this.host.bind(0, input.tex, u('u_src'));
        this.host.bind(1, input.haze, u('u_haze'));
        gl.uniform2i(u('u_srcSizeI'), W, H);
        gl.uniform2i(u('u_grid'), gw, gh);
        gl.uniformMatrix3fv(u('u_toWork'), true, P.space.toWork);
        gl.uniformMatrix3fv(u('u_fromWork'), true, P.space.fromWork);
        gl.uniformMatrix3fv(u('u_wb'), true, P.wb);
        gl.uniform1f(u('u_exposure'), P.exposure);
        gl.uniform1f(u('u_dehaze'), P.dehaze);
        gl.uniform3fv(u('u_air'), input.maps.air);
        gl.uniform1i(u('u_mode'), MODE[src]);
        gl.uniform1f(u('u_threshold'), P.halation?.threshold ?? 1);
        gl.uniform1f(u('u_clip'), P.halation?.clip ?? 1);
      });
    }
    this.made.set(`${src}:0`, key);
    // The levels below were reduced from the old grid.
    for (let k = 1; k <= 6; k++) this.made.delete(`${src}:${k}`);
    return t;
  }

  /** A blur of `sigma` grid cells of a source's grid, on the level its plan picks (reducing down to it as needed). */
  private blur(src: Source, grid: GlowTarget, sigma: number, slot: string, key: string, scale0: [number, number]): GlowTexture {
    const { gl, format } = this.host;
    const plan = blurPlan(sigma, grid.w, grid.h);
    let level = grid;
    for (let k = 1; k <= plan.level; k++) {
      const next = this.host.target(`${src}:${k}`, Math.ceil(level.w / 2), Math.ceil(level.h / 2), format);
      if (this.made.get(`${src}:${k}`) !== key) {
        const from = level;
        this.host.pass('glowReduce', next, (u) => this.host.bind(0, from.tex, u('u_in')));
        this.made.set(`${src}:${k}`, key);
      }
      level = next;
    }
    const out = this.host.target(`${src}:${slot}`, level.w, level.h, format);
    const outKey = `${key}|${plan.level}|${Array.from(plan.kernel).join(',')}`;
    if (this.made.get(`${src}:${slot}`) !== outKey) {
      const tmp = this.host.target(`${src}:tmp`, level.w, level.h, format);
      const run = (input: GlowTarget, output: GlowTarget, dir: [number, number]) =>
        this.host.pass('glowBlur', output, (u) => {
          this.host.bind(0, input.tex, u('u_in'));
          gl.uniform2i(u('u_dir'), dir[0], dir[1]);
          gl.uniform1i(u('u_radius'), plan.kernel.length - 1);
          gl.uniform1fv(u('u_kernel'), plan.kernel);
        });
      run(level, tmp, [1, 0]);
      run(tmp, out, [0, 1]);
      this.made.set(`${src}:${slot}`, outKey);
    }
    const f = 2 ** plan.level;
    return { tex: out.tex, scale: [scale0[0] / f, scale0[1] / f] };
  }

  /** Forgets what was made (the targets were freed). */
  reset(): void {
    this.made.clear();
  }
}
