/**
 * @file gpuRender.ts
 * @description The WebGL2 renderer: the passes of glsl.ts and glslLocal.ts over float textures (EXT_color_buffer_float): RGBA16F for the screen proxy on the main thread, RGBA32F for full-size export tiles in the render worker where the device can render to it (so an export matches the CPU reference within 1/255), else RGBA16F. Heal spots run first, one pass per spot on an 8-bit copy of the source (or, for an export, on patches the caller hands over); masks run as their own pass after develop B, reading a table of their numbers and the brush layers rasterised on the CPU. `create` answers null when the device lacks WebGL2 or float render targets; the callers then use the CPU reference.
 * Used by: the editor canvas (useEditorRenderer), the render worker.
 */
import type { Maps } from './analysis';
import { rasterizeBrushes } from './brush';
import type { PictureSpace } from './color';
import { footprint, footprintMargin, gaussianKernel, grow, type Rect, type Rgba8 } from './cpuRender';
import type { Frame } from './geometry';
import type { GlowGrid } from './glow';
import { shaderSources, VERTEX, type PassName } from './glsl';
import { glowShaderSources, type GlowPassName } from './glslGlow';
import { GlowGpu, type GlowTextures } from './gpuGlow';
import { localShaderSources, type LocalPassName } from './glslLocal';
import { spotsPx, type Patch, type SpotPx } from './heal';
import type { HealSpot, Mask } from './local';
import { maskTable } from './masks';
import { colorStageOn } from './pixel';
import type { Params } from './params';
import { LUT_SIZE } from './curve';

type GL = WebGL2RenderingContext;
type Program = PassName | LocalPassName | GlowPassName;
type Canvas = HTMLCanvasElement | OffscreenCanvas;

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

/** Image sources WebGL can upload directly (a decoded picture), or raw RGBA8 pixels. */
export type SourceInput = Rgba8 | ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageData;

/** `preview` keeps intermediates in half floats (half the GPU memory, fast); `export` asks for full floats. */
export type Precision = 'preview' | 'export';

/** Whether this context can render to RGBA32F: a 1 × 1 framebuffer must be complete. */
function canRender32F(gl: GL): boolean {
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 1, 1);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fbo);
  gl.deleteTexture(tex);
  return ok;
}

export class GpuRenderer {
  /** The format of the float intermediates. */
  private readonly floatFormat: number;
  private readonly programs: Record<Program, WebGLProgram>;
  private readonly uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  private readonly targets = new Map<string, Target>();
  private readonly src: WebGLTexture;
  private srcOrigin: [number, number] = [0, 0];
  private srcSize: [number, number] = [1, 1];
  private readonly coeffs: WebGLTexture;
  private readonly halation: WebGLTexture;
  private readonly lut: WebGLTexture;
  private readonly haze: WebGLTexture;
  private readonly maskTex: WebGLTexture;
  private readonly brush: [WebGLTexture, WebGLTexture];
  private readonly patches: [WebGLTexture, WebGLTexture];
  private readonly srcFbo: WebGLFramebuffer;
  private readonly vao: WebGLVertexArrayObject;
  private srcTexSize: [number, number] = [1, 1];
  private mapsRef: Maps | null = null;
  private lutRef: Float32Array | null = null;
  /** The spots the healed copy of the source was made with, and the masks and footprint the brush layers were drawn for. */
  private healRef: HealSpot[] | null = null;
  /** Bumped when the source or its healed copy changes, so the glows know to start again. */
  private srcVersion = 0;
  private readonly glow: GlowGpu;
  private brushKey: { masks: Mask[]; fp: string } | null = null;

  private constructor(
    private readonly gl: GL,
    readonly canvas: Canvas,
    precision: Precision,
  ) {
    this.floatFormat = precision === 'export' && canRender32F(gl) ? gl.RGBA32F : gl.RGBA16F;
    const sources = shaderSources();
    this.programs = {
      developA: this.program(sources.developA),
      blur: this.program(sources.blur),
      developB: this.program(sources.developB),
      finish: this.program(sources.finish),
      output: this.program(sources.output),
      heal: this.program(localShaderSources().heal),
      local: this.program(localShaderSources().local),
      glowGrid: this.program(glowShaderSources().glowGrid),
      glowReduce: this.program(glowShaderSources().glowReduce),
      glowBlur: this.program(glowShaderSources().glowBlur),
    };
    // The glows are small; full floats where the device renders them keep their sums exact.
    const glowFormat = canRender32F(gl) ? gl.RGBA32F : gl.RGBA16F;
    this.glow = new GlowGpu({
      gl,
      format: glowFormat,
      target: (name, w, h, format) => this.target(`glow:${name}`, w, h, format),
      pass: (name, target, setup) => this.pass(name, target, setup),
      bind: (unit, tex, location) => this.bind(unit, tex, location),
    });
    this.src = this.texture();
    this.coeffs = this.texture();
    this.halation = this.texture();
    this.lut = this.texture();
    this.haze = this.texture();
    this.maskTex = this.texture();
    this.brush = [this.texture(), this.texture()];
    this.patches = [this.texture(), this.texture()];
    this.srcFbo = gl.createFramebuffer();
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
  }

  /** A renderer on the canvas, or null when the device cannot render float textures (or a shader fails). */
  static create(canvas: Canvas, precision: Precision = 'preview'): GpuRenderer | null {
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false, alpha: false }) as GL | null;
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
    try {
      return new GpuRenderer(gl, canvas, precision);
    } catch {
      return null;
    }
  }

  /** The space of what is drawn to the canvas (a P3 photo's preview), so the browser shows it without converting it. */
  setOutputSpace(space: PictureSpace): void {
    if ('drawingBufferColorSpace' in this.gl) this.gl.drawingBufferColorSpace = space;
  }

  /** True when the intermediates are full floats (an export renderer on a device that renders to RGBA32F). */
  get fullPrecision(): boolean {
    return this.floatFormat === this.gl.RGBA32F;
  }

  get maxSize(): number {
    return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;
  }

  /** Uploads the source picture (or the part of it at `origin` of a full source of `fullSize`, for export tiles). */
  setSource(input: SourceInput, origin: [number, number] = [0, 0], fullSize?: [number, number]): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    let w: number;
    let h: number;
    if ('data' in input && 'w' in input) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, input.w, input.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(input.data.buffer, input.data.byteOffset, input.data.byteLength));
      w = input.w;
      h = input.h;
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, input);
      w = input.width;
      h = input.height;
    }
    this.srcOrigin = origin;
    this.srcSize = fullSize ?? [w, h];
    this.srcTexSize = [w, h];
    this.srcVersion++;
    this.healRef = null;
    this.brushKey = null;
  }

  /** Uploads the analysis maps (only when they changed). */
  private setMaps(maps: Maps): void {
    if (this.mapsRef === maps) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.coeffs);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, maps.w, maps.h, 0, gl.RGBA, gl.FLOAT, maps.coeffs);
    gl.bindTexture(gl.TEXTURE_2D, this.halation);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, maps.w, maps.h, 0, gl.RED, gl.FLOAT, maps.halation);
    gl.bindTexture(gl.TEXTURE_2D, this.haze);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, maps.w, maps.h, 0, gl.RED, gl.FLOAT, maps.dehaze);
    this.mapsRef = maps;
  }

  private setLut(lut: Float32Array | null): void {
    if (!lut || this.lutRef === lut) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.lut);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, LUT_SIZE, 1, 0, gl.RGBA, gl.FLOAT, lut);
    this.lutRef = lut;
  }

  /**
   * Renders the rectangle `out` of the frame (all of it by default). With `toCanvas`, the result is drawn on the
   * canvas (resized to the rectangle) and null is returned; otherwise its RGBA8 pixels are read back, top row first.
   * P's heal spots apply only to a whole source (the proxy); `overlay` shows where mask number `overlay` applies.
   * `glowGrid` is the glow grid of the whole picture, built on the CPU, for a source that is a tile; a whole source
   * makes its own.
   */
  render(frame: Frame, maps: Maps, P: Params, options: { out?: Rect; clipping?: boolean; toCanvas?: boolean; overlay?: number; glowGrid?: GlowGrid } = {}): Uint8Array | null {
    const gl = this.gl;
    const out = options.out ?? { x: 0, y: 0, w: frame.outW, h: frame.outH };
    const [srcW, srcH] = this.srcSize;
    const kernel = gaussianKernel(Math.max(srcW, srcH));
    const ext = grow(out, frame.outW, frame.outH);
    const fp = footprint(frame, ext, srcW, srcH, footprintMargin(kernel));
    this.setMaps(maps);
    this.setLut(P.curve);
    const source = P.heal.length > 0 ? this.healed(P.heal) : this.src;
    const glow = this.glows(P, source, maps, options.glowGrid);

    const a = this.target('a', fp.w, fp.h);
    this.pass('developA', a, (u) => {
      this.bind(0, source, u('u_src'));
      this.bind(1, this.halation, u('u_hal'));
      this.bind(2, this.haze, u('u_haze'));
      gl.uniform1f(u('u_dehaze'), P.dehaze);
      gl.uniform3fv(u('u_air'), maps.air);
      gl.uniform2i(u('u_srcTexOrigin'), this.srcOrigin[0], this.srcOrigin[1]);
      gl.uniform2i(u('u_fpOrigin'), fp.x, fp.y);
      gl.uniform2f(u('u_srcSize'), srcW, srcH);
      gl.uniformMatrix3fv(u('u_wb'), true, P.wb);
      gl.uniformMatrix3fv(u('u_toWork'), true, P.space.toWork);
      gl.uniform1f(u('u_exposure'), P.exposure);
      const L = P.look;
      gl.uniform1i(u('u_look'), L ? 1 : 0);
      if (L) {
        gl.uniform1i(u('u_mono'), L.mono ? 1 : 0);
        gl.uniform1i(u('u_halation'), L.halation ? 1 : 0);
        gl.uniform1f(u('u_lookAmount'), P.lookAmount);
        gl.uniform1fv(u('u_curve'), [L.contrast, L.toeStart, L.toeRange, L.shoulderStart, L.shoulderRange, L.blackLift]);
        gl.uniform1fv(u('u_bandH'), L.bandH);
        gl.uniform1fv(u('u_bandC'), L.bandC);
        gl.uniform1fv(u('u_bandL'), L.bandL);
        gl.uniform3f(u('u_chroma'), L.chromaScale, L.knee, L.range);
        gl.uniform2fv(u('u_warm'), L.warm);
        gl.uniform2fv(u('u_splitS'), L.splitShadows);
        gl.uniform2fv(u('u_splitH'), L.splitHighlights);
        gl.uniform3fv(u('u_monoW'), L.mono ?? [0, 0, 0]);
        const hal = L.halation;
        gl.uniform4f(u('u_hal4'), hal?.amount ?? 0, hal?.tint[0] ?? 0, hal?.tint[1] ?? 0, hal?.tint[2] ?? 0);
      }
      gl.uniform1i(u('u_bloomOn'), glow?.bloom ? 1 : 0);
      gl.uniform1i(u('u_halOn'), glow?.halation ? 1 : 0);
      const levels = [glow?.bloom?.[0], glow?.bloom?.[1], glow?.halation?.[0], glow?.halation?.[1]];
      levels.forEach((l, i) => this.bind(3 + i, l?.tex ?? this.haze, u(`u_glow${i}`)));
      gl.uniform2fv(u('u_glowScale'), levels.flatMap((l) => l?.scale ?? [1, 1]));
      gl.uniform1f(u('u_bloomAmount'), P.bloom?.amount ?? 0);
      gl.uniform3fv(u('u_bloomTint'), P.bloom?.tint ?? [1, 1, 1]);
      gl.uniform1f(u('u_halAmount'), P.halation?.amount ?? 0);
      gl.uniform3fv(u('u_halTint'), P.halation?.tint ?? [1, 1, 1]);
    });

    let blurred = a;
    if (P.texture !== 0) {
      const h1 = this.target('blur1', fp.w, fp.h);
      const h2 = this.target('blur2', fp.w, fp.h);
      const blur = (input: Target, output: Target, dir: [number, number], channel: number) =>
        this.pass('blur', output, (u) => {
          this.bind(0, input.tex, u('u_in'));
          gl.uniform2i(u('u_dir'), dir[0], dir[1]);
          gl.uniform1i(u('u_channel'), channel);
          gl.uniform1i(u('u_radius'), kernel.length - 1);
          gl.uniform1fv(u('u_kernel'), kernel);
        });
      blur(a, h1, [1, 0], 3);
      blur(h1, h2, [0, 1], 0);
      blurred = h2;
    }

    const dev = this.target('dev', fp.w, fp.h);
    this.pass('developB', dev, (u) => {
      this.bind(0, a.tex, u('u_a'));
      this.bind(1, blurred.tex, u('u_blur'));
      this.bind(2, this.coeffs, u('u_coeffs'));
      this.bind(3, this.lut, u('u_lut'));
      gl.uniform2i(u('u_fpOrigin'), fp.x, fp.y);
      gl.uniform2f(u('u_srcSize'), srcW, srcH);
      gl.uniform1i(u('u_useBlur'), P.texture !== 0 ? 1 : 0);
      gl.uniform1i(u('u_curveOn'), P.curve ? 1 : 0);
      gl.uniform1i(u('u_colorOn'), colorStageOn(P) ? 1 : 0);
      gl.uniform4f(u('u_tone'), P.highlights, P.shadows, P.whites, P.blacks);
      gl.uniform1f(u('u_contrast'), P.contrast);
      gl.uniform2f(u('u_color'), P.vibrance, P.saturation);
      gl.uniform1fv(u('u_mixH'), P.mixerH);
      gl.uniform1fv(u('u_mixS'), P.mixerS);
      gl.uniform1fv(u('u_mixL'), P.mixerL);
      gl.uniform2fv(u('u_gS'), P.gradeShadows);
      gl.uniform2fv(u('u_gM'), P.gradeMidtones);
      gl.uniform2fv(u('u_gH'), P.gradeHighlights);
      gl.uniform2fv(u('u_gG'), P.gradeGlobal);
      gl.uniform4fv(u('u_gLum'), P.gradeLum);
      gl.uniform1f(u('u_pivot'), P.gradePivot);
      gl.uniform1f(u('u_blend'), P.gradeBlend);
      gl.uniform1i(u('u_bwOn'), P.mono ? 1 : 0);
      gl.uniform1fv(u('u_bw'), P.mono ?? [0, 0, 0, 0, 0, 0, 0, 0]);
      gl.uniform2f(u('u_detail'), P.clarity, P.texture);
    });

    let developed = dev;
    const table = maskTable(P.masks, srcW, srcH);
    if (table.count > 0) {
      this.setBrush(P.masks, fp, srcW, srcH);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, table.texels, 1, 0, gl.RGBA, gl.FLOAT, table.data);
      developed = this.target('local', fp.w, fp.h);
      this.pass('local', developed, (u) => {
        this.bind(0, dev.tex, u('u_dev'));
        this.bind(1, a.tex, u('u_a'));
        this.bind(2, this.coeffs, u('u_coeffs'));
        this.bind(3, this.maskTex, u('u_masks'));
        this.bind(4, this.brush[0], u('u_brush0'));
        this.bind(5, this.brush[1], u('u_brush1'));
        gl.uniform2i(u('u_fpOrigin'), fp.x, fp.y);
        gl.uniform2f(u('u_srcSize'), srcW, srcH);
        gl.uniform1i(u('u_count'), table.count);
        gl.uniform1i(u('u_overlay'), options.overlay ?? -1);
      });
    }

    const fin = this.target('fin', ext.w, ext.h);
    this.pass('finish', fin, (u) => {
      this.bind(0, developed.tex, u('u_dev'));
      gl.uniform2i(u('u_extOrigin'), ext.x, ext.y);
      gl.uniform2i(u('u_fpOrigin'), fp.x, fp.y);
      gl.uniform2i(u('u_srcSizeI'), srcW, srcH);
      gl.uniform2f(u('u_outSize'), frame.outW, frame.outH);
      const m = frame.m;
      gl.uniformMatrix3fv(u('u_map'), false, [m[0], m[3], 0, m[1], m[4], 0, m[2], m[5], 1]);
      gl.uniform1f(u('u_vignette'), P.vignette);
      gl.uniform1f(u('u_grain'), P.grainAmount);
      gl.uniform1f(u('u_cells'), P.grainCells);
      gl.uniform1f(u('u_rough'), P.grainRoughness);
      gl.uniform1f(u('u_grainColor'), P.grainColor);
      gl.uniform1ui(u('u_seed'), P.seed);
    });

    const toCanvas = options.toCanvas === true;
    const result = toCanvas ? null : this.target('out', out.w, out.h, gl.RGBA8);
    if (toCanvas) {
      this.canvas.width = out.w;
      this.canvas.height = out.h;
    }
    this.pass('output', result, (u) => {
      this.bind(0, fin.tex, u('u_fin'));
      gl.uniform2i(u('u_extOrigin'), ext.x, ext.y);
      gl.uniform2i(u('u_outOrigin'), out.x, out.y);
      gl.uniform2i(u('u_outSize'), frame.outW, frame.outH);
      gl.uniform1i(u('u_flipHeight'), toCanvas ? out.h : 0);
      gl.uniform1f(u('u_sharpen'), P.sharpen);
      gl.uniform1i(u('u_clipping'), options.clipping ? 1 : 0);
      gl.uniformMatrix3fv(u('u_fromWork'), true, P.space.fromWork);
      gl.uniform3fv(u('u_outLuma'), P.space.luma);
    }, [out.w, out.h]);
    if (!result) return null;
    const pixels = new Uint8Array(out.w * out.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, result.fbo);
    gl.readPixels(0, 0, out.w, out.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return pixels;
  }

  /** The blurred glows of P, or null when it has none. A tile of an export must bring the CPU's grid. */
  private glows(P: Params, source: WebGLTexture, maps: Maps, grid: GlowGrid | undefined): GlowTextures | null {
    if (!P.halation && !P.bloom) return null;
    const [W, H] = this.srcSize;
    if (grid) return this.glow.textures(P, W, H, { kind: 'grid', grid });
    if (this.srcOrigin[0] !== 0 || this.srcOrigin[1] !== 0 || this.srcTexSize[0] !== W || this.srcTexSize[1] !== H) throw new Error('the glows of a tile need the glow grid of the whole picture');
    return this.glow.textures(P, W, H, { kind: 'texture', tex: source, version: `${this.srcVersion}`, haze: this.haze, maps });
  }

  /** Frees the GPU memory; the renderer is unusable afterwards. */
  dispose(): void {
    const gl = this.gl;
    for (const t of this.targets.values()) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
    }
    this.targets.clear();
    this.glow.reset();
    for (const tex of [this.src, this.coeffs, this.halation, this.lut, this.haze, this.maskTex, ...this.brush, ...this.patches]) gl.deleteTexture(tex);
    gl.deleteFramebuffer(this.srcFbo);
    for (const p of Object.values(this.programs)) gl.deleteProgram(p);
    this.uniforms.clear();
    gl.bindVertexArray(null);
    gl.deleteVertexArray(this.vao);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    // The drawing buffer of a canvas that is never shown again is released with its size.
    this.canvas.width = 1;
    this.canvas.height = 1;
  }

  // --- Local edits ---------------------------------------------------------------------------------------------------

  /** The source with the spots applied, kept until the spots or the source change. The source must be the whole picture. */
  private healed(spots: HealSpot[]): WebGLTexture {
    const gl = this.gl;
    const [w, h] = this.srcTexSize;
    const healed = this.target('healed', w, h, gl.RGBA8);
    if (this.healRef === spots) return healed.tex;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.srcFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.src, 0);
    gl.bindTexture(gl.TEXTURE_2D, healed.tex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const px = spotsPx(spots, w, h);
    const tmp = this.target('healTmp', Math.max(...px.map((s) => s.rect.w)), Math.max(...px.map((s) => s.rect.h)), gl.RGBA8);
    for (const s of px) {
      this.healPass(s, { tex: healed.tex, x: 0, y: 0 }, { tex: healed.tex, x: 0, y: 0 }, [w, h], tmp);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, tmp.fbo);
      gl.bindTexture(gl.TEXTURE_2D, healed.tex);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, s.rect.x, s.rect.y, 0, 0, s.rect.w, s.rect.h);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    }
    this.healRef = spots;
    this.srcVersion++;
    return healed.tex;
  }

  private healPass(s: SpotPx, tgt: { tex: WebGLTexture; x: number; y: number }, from: { tex: WebGLTexture; x: number; y: number }, size: [number, number], out: Target): void {
    const gl = this.gl;
    this.pass(
      'heal',
      out,
      (u) => {
        this.bind(0, tgt.tex, u('u_tgt'));
        this.bind(1, from.tex, u('u_from'));
        gl.uniform2i(u('u_tgtOrigin'), tgt.x, tgt.y);
        gl.uniform2i(u('u_fromOrigin'), from.x, from.y);
        gl.uniform2i(u('u_imgSize'), size[0], size[1]);
        gl.uniform2i(u('u_rectOrigin'), s.rect.x, s.rect.y);
        gl.uniform4f(u('u_spot'), s.tx, s.ty, s.r, s.feather);
        gl.uniform2f(u('u_mix'), s.opacity, s.heal ? 1 : 0);
        gl.uniform2i(u('u_off'), s.off[0], s.off[1]);
        gl.uniform2iv(u('u_ring'), s.ring.flat());
      },
      [s.rect.w, s.rect.h],
    );
  }

  /**
   * One spot of a full-size export: the new RGBA pixels of its rectangle, from the patches around its target and its
   * source (heal.ts's `healRect` on the GPU).
   */
  healPatch(s: SpotPx, tgt: Patch, from: Patch, size: [number, number]): Uint8Array {
    const gl = this.gl;
    const upload = (tex: WebGLTexture, p: Patch) => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, p.img.w, p.img.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(p.img.data.buffer, p.img.data.byteOffset, p.img.data.byteLength));
    };
    upload(this.patches[0], tgt);
    upload(this.patches[1], from);
    const out = this.target('healTmp', s.rect.w, s.rect.h, gl.RGBA8);
    this.healPass(s, { tex: this.patches[0], x: tgt.x, y: tgt.y }, { tex: this.patches[1], x: from.x, y: from.y }, size, out);
    const pixels = new Uint8Array(s.rect.w * s.rect.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
    gl.readPixels(0, 0, s.rect.w, s.rect.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return pixels;
  }

  /** Draws and uploads the brush layers for this footprint, unless they are the ones already there. */
  private setBrush(masks: Mask[], fp: Rect, srcW: number, srcH: number): void {
    const key = `${fp.x},${fp.y},${fp.w},${fp.h},${srcW},${srcH}`;
    if (this.brushKey?.masks === masks && this.brushKey.fp === key) return;
    const gl = this.gl;
    const planes = rasterizeBrushes(masks, fp, srcW, srcH);
    for (const [i, tex] of this.brush.entries()) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (planes) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, planes.w, planes.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, planes.planes[i === 0 ? 0 : 1]);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    this.brushKey = { masks, fp: key };
  }

  // --- Plumbing ------------------------------------------------------------------------------------------------------

  private program(fragment: string): WebGLProgram {
    const gl = this.gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('createShader failed');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(shader) ?? ''}`);
      return shader;
    };
    const program = gl.createProgram();
    const vertex = compile(gl.VERTEX_SHADER, VERTEX);
    const frag = compile(gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    // A linked program keeps its own copy: the shader objects (the vertex one is compiled again for every program) are
    // not needed any more and would otherwise live as long as the context.
    for (const shader of [vertex, frag]) {
      gl.detachShader(program, shader);
      gl.deleteShader(shader);
    }
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(program) ?? ''}`);
    return program;
  }

  private texture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private target(name: string, w: number, h: number, format: number = this.floatFormat): Target {
    const gl = this.gl;
    const existing = this.targets.get(name);
    if (existing && existing.w === w && existing.h === h) return existing;
    if (existing) {
      gl.deleteTexture(existing.tex);
      gl.deleteFramebuffer(existing.fbo);
    }
    const tex = this.texture();
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const t = { tex, fbo, w, h };
    this.targets.set(name, t);
    return t;
  }

  private bind(unit: number, tex: WebGLTexture, location: WebGLUniformLocation | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(location, unit);
  }

  private pass(name: Program, target: Target | null, setup: (u: (name: string) => WebGLUniformLocation | null) => void, size?: [number, number]): void {
    const gl = this.gl;
    const program = this.programs[name];
    gl.useProgram(program);
    let cache = this.uniforms.get(program);
    if (!cache) {
      cache = new Map();
      this.uniforms.set(program, cache);
    }
    const known = cache;
    setup((uniform) => {
      if (!known.has(uniform)) known.set(uniform, gl.getUniformLocation(program, uniform));
      return known.get(uniform) ?? null;
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fbo ?? null);
    gl.viewport(0, 0, size?.[0] ?? target?.w ?? 1, size?.[1] ?? target?.h ?? 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}
