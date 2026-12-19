/**
 * @file glsl.ts
 * @description The WebGL2 fragment passes, generated as GLSL ES 3.00 source: develop A (with dehaze and the glows' sampling; the glow passes themselves are in glslGlow.ts), the separable texture blur, develop B, finishing (resampling, vignette, grain with its colour) and output (sharpening, gamut mapping, sRGB, dither, clipping). Each function is pixel.ts written again in GLSL; the constants come from color.ts and pixel.ts so both paths share one set of numbers.
 *
 * Images are RGBA16F; the analysis maps and the curve are RGBA32F/R32F read with texelFetch and interpolated by hand,
 * because hardware filtering of float textures is optional and its weights are not exact enough for the parity test.
 * The local passes (heal, masks) are in glslLocal.ts, on the same COMMON code.
 * Used by: gpuRender.ts, glslLocal.ts, the shader-source test.
 */
import { LUMA, M2020_TO_709, M709_TO_2020, OK_M1, OK_M1_INV, OK_M2, OK_M2_INV, type Mat3 } from './color';
import { MAX_BLUR_RADIUS } from './cpuRender';
import { T_MIN } from './dehaze';
import { BLOOM_SOURCE, HAL_CLIPPED, HAL_GAIN, HAL_KNEE, HAL_MAX, HAL_WIDE, HIGHLIGHT_BOOST } from './glow';
import { BAND_CENTERS, BAND_NEXT, BAND_PREV, GRAIN_KNEE, GRAIN_SALT, MID } from './pixel';

/** A number as a GLSL float literal. */
export function glslFloat(x: number): string {
  const s = Number.isInteger(x) ? `${x}.0` : x.toPrecision(10);
  return s.includes('e') && !s.includes('.') ? s.replace('e', '.0e') : s;
}

/** A row-major matrix as a GLSL mat3 (which is column-major). */
export function glslMat(m: Mat3): string {
  const order = [0, 3, 6, 1, 4, 7, 2, 5, 8];
  return `mat3(${order.map((i) => glslFloat(m[i] ?? 0)).join(', ')})`;
}

const floats = (xs: number[]) => `float[${xs.length}](${xs.map(glslFloat).join(', ')})`;

export const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const COMMON = `
const mat3 M709_TO_2020 = ${glslMat(M709_TO_2020)};
const mat3 M2020_TO_709 = ${glslMat(M2020_TO_709)};
const mat3 OK_M1 = ${glslMat(OK_M1)};
const mat3 OK_M2 = ${glslMat(OK_M2)};
const mat3 OK_M1_INV = ${glslMat(OK_M1_INV)};
const mat3 OK_M2_INV = ${glslMat(OK_M2_INV)};
const vec3 LUMA = vec3(${LUMA.map(glslFloat).join(', ')});
const float MID = ${glslFloat(MID)};
const float DEG = ${glslFloat(180 / Math.PI)};
const float BAND_C[8] = ${floats(BAND_CENTERS)};
const float BAND_N[8] = ${floats(BAND_NEXT)};
const float BAND_P[8] = ${floats(BAND_PREV)};

float sstep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float cbrtf(float x) { return sign(x) * pow(abs(x), 1.0 / 3.0); }
float lum(vec3 c) { return dot(c, LUMA); }
float logLuma(vec3 c) { return log2(max(lum(c), 1e-7)); }
vec3 oklab(vec3 c) { vec3 l = OK_M1 * c; return OK_M2 * vec3(cbrtf(l.x), cbrtf(l.y), cbrtf(l.z)); }
vec3 fromLab(vec3 lab) { vec3 l = OK_M2_INV * lab; return OK_M1_INV * (l * l * l); }
float hueOf(float a, float b, float C) { if (C < 1e-9) return 0.0; float h = atan(b, a) * DEG; return h < 0.0 ? h + 360.0 : h; }
float srgbToLinear(float v) { return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4); }
float linearToSrgb(float v) { return v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1.0 / 2.4) - 0.055; }
float bandWeight(float h, int i) {
  float d = mod(h - BAND_C[i] + 540.0, 360.0) - 180.0;
  float t = clamp(d >= 0.0 ? 1.0 - d / BAND_N[i] : 1.0 + d / BAND_P[i], 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float skinProtect(float h) { return sstep(25.0, 40.0, h) * (1.0 - sstep(70.0, 85.0, h)); }

uint hash32(uint x) {
  x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u;
  return x;
}
float hashFloat(uint x, uint y, uint seed) { return float(hash32(x + hash32(y + seed)) >> 8u) / 16777216.0; }

/** Bilinear sample of a map at source pixel s (an integer position) of a source of size srcSize. */
vec4 sampleMap(sampler2D m, vec2 s, vec2 srcSize) {
  ivec2 size = textureSize(m, 0);
  vec2 f = (s + 0.5) / srcSize * vec2(size) - 0.5;
  vec2 fl = floor(f);
  vec2 t = f - fl;
  ivec2 i0 = ivec2(fl);
  ivec2 hi = size - 1;
  vec4 a = texelFetch(m, clamp(i0, ivec2(0), hi), 0);
  vec4 b = texelFetch(m, clamp(i0 + ivec2(1, 0), ivec2(0), hi), 0);
  vec4 c = texelFetch(m, clamp(i0 + ivec2(0, 1), ivec2(0), hi), 0);
  vec4 d = texelFetch(m, clamp(i0 + ivec2(1, 1), ivec2(0), hi), 0);
  vec4 top = a * (1.0 - t.x) + b * t.x;
  vec4 bottom = c * (1.0 - t.x) + d * t.x;
  return top * (1.0 - t.y) + bottom * t.y;
}
`;

/** The glows' sources of one pixel (glow.ts's halationSource and bloomSource); develop A and the glow grid pass share them. */
export const GLOW_SOURCES = `
float glowBoost(float Y) { return 1.0 + ${glslFloat(HIGHLIGHT_BOOST)} * sstep(0.9, 1.0, Y); }
float halChannel(float v, float threshold, float clip) {
  return max(v, 0.0) * sstep(threshold - ${glslFloat(HAL_KNEE)} * clip, threshold, v) * (1.0 + ${glslFloat(HAL_CLIPPED)} * sstep(0.97 * clip, clip, v));
}
vec3 halSource(vec3 c, float threshold, float clip, mat3 fromWork) {
  vec3 q = fromWork * c;
  return vec3(halChannel(q.r, threshold, clip), halChannel(q.g, threshold, clip), halChannel(q.b, threshold, clip));
}
vec3 bloomSource(vec3 c) {
  float Y = lum(c);
  return max(c, vec3(0.0)) * (sstep(${glslFloat(BLOOM_SOURCE[0])}, ${glslFloat(BLOOM_SOURCE[1])}, Y) * glowBoost(Y));
}
`;

/**
 * Develop A's part: samplers u_glow0 … u_glow3 (bloom's softened picture and highlight glow, halation's core and wide
 * tail), each with its scale from source pixels to its cells, the glows' strengths and tints, and the picture's space
 * (halation is worked in its channels).
 */
const GLOW_APPLY = `${GLOW_SOURCES}
uniform bool u_bloomOn;
uniform bool u_halOn;
uniform sampler2D u_glow0;
uniform sampler2D u_glow1;
uniform sampler2D u_glow2;
uniform sampler2D u_glow3;
uniform vec2 u_glowScale[4];
uniform float u_bloomAmount;
uniform vec3 u_bloomTint;
uniform float u_halAmount;
uniform vec3 u_halTint;
uniform mat3 u_toWork;

vec3 sampleLevel(sampler2D m, vec2 scale, vec2 s) {
  ivec2 size = textureSize(m, 0);
  vec2 f = (s + 0.5) * scale - 0.5;
  vec2 fl = floor(f);
  vec2 t = f - fl;
  ivec2 i0 = ivec2(fl);
  ivec2 hi = size - 1;
  vec3 a = texelFetch(m, clamp(i0, ivec2(0), hi), 0).rgb;
  vec3 b = texelFetch(m, clamp(i0 + ivec2(1, 0), ivec2(0), hi), 0).rgb;
  vec3 c = texelFetch(m, clamp(i0 + ivec2(0, 1), ivec2(0), hi), 0).rgb;
  vec3 d = texelFetch(m, clamp(i0 + ivec2(1, 1), ivec2(0), hi), 0).rgb;
  return (a * (1.0 - t.x) + b * t.x) * (1.0 - t.y) + (c * (1.0 - t.x) + d * t.x) * t.y;
}

vec3 applyGlow(vec3 c, vec2 s) {
  vec3 out_ = c;
  if (u_bloomOn) {
    vec3 spread = max(sampleLevel(u_glow1, u_glowScale[1], s) - bloomSource(c), vec3(0.0));
    vec3 g = (sampleLevel(u_glow0, u_glowScale[0], s) + spread) * u_bloomTint;
    out_ = out_ + u_bloomAmount * (g - out_);
  }
  if (u_halOn) {
    vec3 w = vec3(${HAL_WIDE.map(glslFloat).join(', ')});
    vec3 core = sampleLevel(u_glow2, u_glowScale[2], s);
    vec3 wide = sampleLevel(u_glow3, u_glowScale[3], s);
    vec3 k = ${glslFloat(HAL_GAIN)} * u_halTint * (w * wide + (1.0 - w) * core);
    float km = max(k.r, max(k.g, k.b));
    float open_ = 1.0 - clamp(lum(out_), 0.0, 1.0);
    float hm = ${glslFloat(HAL_MAX)};
    if (km > 0.0) out_ += u_toWork * (k * (u_halAmount * hm * (1.0 - exp(-km / hm)) / km * (open_ * open_)));
  }
  return out_;
}
`;

const DEVELOP_A = `${HEADER}${COMMON}${GLOW_APPLY}
uniform sampler2D u_src;
uniform sampler2D u_hal;
uniform sampler2D u_haze;
uniform float u_dehaze;
uniform vec3 u_air;
uniform ivec2 u_srcTexOrigin;
uniform ivec2 u_fpOrigin;
uniform vec2 u_srcSize;
uniform mat3 u_wb;
uniform float u_exposure;
uniform bool u_look;
uniform bool u_mono;
uniform bool u_halation;
uniform float u_lookAmount;
uniform float u_curve[6];
uniform float u_bandH[8];
uniform float u_bandC[8];
uniform float u_bandL[8];
uniform vec3 u_chroma;
uniform vec2 u_warm;
uniform vec2 u_splitS;
uniform vec2 u_splitH;
uniform vec3 u_monoW;
uniform vec4 u_hal4;
out vec4 outColor;

float filmCurve(float Y) {
  float x = log2(max(Y, 1e-7) / 0.18) * u_curve[0];
  if (x > u_curve[3]) x = u_curve[3] + u_curve[4] * (1.0 - exp(-(x - u_curve[3]) / u_curve[4]));
  if (x < -u_curve[1]) x = -u_curve[1] - u_curve[2] * (1.0 - exp((x + u_curve[1]) / u_curve[2]));
  return u_curve[5] + (1.0 - u_curve[5]) * 0.18 * pow(2.0, x);
}

vec3 holdInGamut(vec3 lab) {
  vec3 s = M2020_TO_709 * fromLab(lab);
  float Y = 0.2126 * s.r + 0.7152 * s.g + 0.0722 * s.b;
  float mx = max(s.r, max(s.g, s.b));
  if (mx <= ${glslFloat(0.99)} || Y >= ${glslFloat(0.99)}) return lab;
  float t = (${glslFloat(0.99)} - Y) / (mx - Y);
  return oklab(M709_TO_2020 * (vec3(Y) + (s - vec3(Y)) * t));
}

vec3 applyLook(vec3 c, float hal) {
  vec3 before = oklab(c);
  vec3 col = c;
  if (u_mono) col = vec3(dot(u_monoW, c));
  float Y = lum(col);
  float Y2 = filmCurve(Y);
  col = Y > 1e-6 ? col * (Y2 / Y) : vec3(Y2);
  if (u_halation) col += hal * u_hal4.x * u_hal4.yzw;
  vec3 lab = oklab(col);
  float l = lab.x; float a = lab.y; float b = lab.z;
  if (!u_mono) {
    float C = length(vec2(a, b));
    float h = hueOf(a, b, C);
    float p = skinProtect(h);
    float dh = 0.0; float dc = 0.0; float dl = 0.0;
    for (int i = 0; i < 8; i++) {
      float w = bandWeight(h, i);
      dh += w * u_bandH[i]; dc += w * u_bandC[i]; dl += w * u_bandL[i];
    }
    h += dh * (1.0 - 0.85 * p);
    C *= (1.0 + dc * (1.0 - 0.6 * p)) * u_chroma.x;
    l += dl * (1.0 - 0.6 * p) * sstep(0.02, 0.08, C);
    if (C > u_chroma.y) C = u_chroma.y + (C - u_chroma.y) / (1.0 + (C - u_chroma.y) / u_chroma.z);
    a = C * cos(h / DEG); b = C * sin(h / DEG);
  }
  float ww = sstep(0.5, 1.0, l);
  float ws = 1.0 - sstep(0.1, 0.5, l);
  float wh = sstep(0.5, 0.9, l);
  a += u_warm.x * ww + u_splitS.x * ws + u_splitH.x * wh;
  b += u_warm.y * ww + u_splitS.y * ws + u_splitH.y * wh;
  return fromLab(before + (holdInGamut(vec3(l, a, b)) - before) * u_lookAmount);
}

vec3 dehazePixel(vec3 c, float t) {
  if (u_dehaze > 0.0) {
    float ta = max(${glslFloat(T_MIN)}, 1.0 - u_dehaze * (1.0 - t));
    return max((c - u_air) / ta + u_air, vec3(0.0));
  }
  float k = -u_dehaze * (0.35 + 0.4 * (1.0 - t));
  return c + (u_air - c) * k;
}

void main() {
  ivec2 local = ivec2(gl_FragCoord.xy);
  ivec2 abs_ = local + u_fpOrigin;
  vec3 s = texelFetch(u_src, abs_ - u_srcTexOrigin, 0).rgb;
  vec3 c = u_toWork * vec3(srgbToLinear(s.r), srgbToLinear(s.g), srgbToLinear(s.b));
  c = (u_wb * c) * u_exposure;
  if (u_dehaze != 0.0) c = dehazePixel(c, sampleMap(u_haze, vec2(abs_), u_srcSize).r);
  if (u_bloomOn || u_halOn) c = applyGlow(c, vec2(abs_));
  if (u_look) {
    float hal = u_halation ? sampleMap(u_hal, vec2(abs_), u_srcSize).r : 0.0;
    c = applyLook(c, hal);
  }
  outColor = vec4(c, logLuma(c));
}
`;

const BLUR = `${HEADER}
uniform sampler2D u_in;
uniform ivec2 u_dir;
uniform int u_channel;
uniform int u_radius;
uniform float u_kernel[${MAX_BLUR_RADIUS + 1}];
out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 hi = textureSize(u_in, 0) - 1;
  float s = 0.0;
  for (int k = -${MAX_BLUR_RADIUS}; k <= ${MAX_BLUR_RADIUS}; k++) {
    if (k < -u_radius || k > u_radius) continue;
    vec4 v = texelFetch(u_in, clamp(p + u_dir * k, ivec2(0), hi), 0);
    s += u_kernel[abs(k)] * (u_channel == 3 ? v.a : v.r);
  }
  outColor = vec4(s, 0.0, 0.0, 1.0);
}
`;

const DEVELOP_B = `${HEADER}${COMMON}
uniform sampler2D u_a;
uniform sampler2D u_blur;
uniform sampler2D u_coeffs;
uniform sampler2D u_lut;
uniform ivec2 u_fpOrigin;
uniform vec2 u_srcSize;
uniform bool u_useBlur;
uniform bool u_curveOn;
uniform bool u_colorOn;
uniform vec4 u_tone;
uniform float u_contrast;
uniform vec2 u_color;
uniform float u_mixH[8];
uniform float u_mixS[8];
uniform float u_mixL[8];
uniform vec2 u_gS;
uniform vec2 u_gM;
uniform vec2 u_gH;
uniform vec2 u_gG;
uniform vec4 u_gLum;
uniform float u_pivot;
uniform float u_blend;
uniform bool u_bwOn;
uniform float u_bw[8];
uniform vec2 u_detail;
out vec4 outColor;

float curveChannel(float x, int ch) {
  float e = linearToSrgb(max(x, 0.0));
  float pos = min(e, 1.0) * 4095.0;
  int i = min(4094, int(floor(pos)));
  float f = pos - float(i);
  float v = texelFetch(u_lut, ivec2(i, 0), 0)[ch] * (1.0 - f) + texelFetch(u_lut, ivec2(i + 1, 0), 0)[ch] * f + max(e - 1.0, 0.0);
  return srgbToLinear(v) + min(x, 0.0);
}

vec3 gradeWeights(float L) {
  float k = u_blend;
  float s0 = u_pivot * max(0.0, 1.0 - k);
  float s1 = max(s0 + 0.02, u_pivot + (1.0 - u_pivot) * max(0.0, k - 1.0));
  float h0 = u_pivot - u_pivot * max(0.0, k - 1.0);
  float h1 = max(h0 + 0.02, u_pivot + (1.0 - u_pivot) * min(1.0, k));
  float wm = L < u_pivot ? sstep(0.0, u_pivot, L) : 1.0 - sstep(u_pivot, 1.0, L);
  return vec3(1.0 - sstep(s0, s1, L), wm, sstep(h0, h1, L));
}

vec3 colorStage(vec3 c) {
  vec3 lab = oklab(c);
  float L = lab.x;
  float C = length(lab.yz);
  float h = hueOf(lab.y, lab.z, C);
  if (u_bwOn) {
    float stops = 0.0;
    for (int i = 0; i < 8; i++) stops += bandWeight(h, i) * u_bw[i];
    L = cbrtf(max(lum(c), 0.0) * pow(2.0, stops * sstep(0.0, 0.16, C)));
    C = 0.0;
    h = 0.0;
  }
  float p = skinProtect(h);
  C *= 1.0 + u_color.x * (1.0 - sstep(0.0, 0.2, C)) * (u_color.x > 0.0 ? 1.0 - 0.5 * p : 1.0);
  C *= 1.0 + u_color.y;
  float dh = 0.0; float ds = 0.0; float dl = 0.0;
  for (int i = 0; i < 8; i++) {
    float w = bandWeight(h, i);
    dh += w * u_mixH[i]; ds += w * u_mixS[i]; dl += w * u_mixL[i];
  }
  h += dh;
  C = max(0.0, C * (1.0 + ds));
  L += dl * 0.1 * sstep(0.01, 0.06, C);
  float a = C * cos(h / DEG);
  float b = C * sin(h / DEG);
  vec3 w = gradeWeights(L);
  a += u_gS.x * w.x + u_gM.x * w.y + u_gH.x * w.z + u_gG.x;
  b += u_gS.y * w.x + u_gM.y * w.y + u_gH.y * w.z + u_gG.y;
  L += dot(u_gLum.xyz, w) + u_gLum.w;
  return fromLab(vec3(L, a, b));
}

void main() {
  ivec2 local = ivec2(gl_FragCoord.xy);
  vec4 A = texelFetch(u_a, local, 0);
  float lPre = A.a;
  float blurred = u_useBlur ? texelFetch(u_blur, local, 0).r : lPre;
  vec4 m = sampleMap(u_coeffs, vec2(local + u_fpOrigin), u_srcSize);
  float base = m.x * lPre + m.y;
  float detail = lPre - base;
  float u = base - MID;
  float bn = base + u_tone.x * 1.2 * sstep(-0.5, 2.5, u) + u_tone.y * 1.2 * (1.0 - sstep(-5.0, 0.5, u));
  float l1 = bn + detail;
  float u1 = l1 - MID;
  l1 += u_tone.z * 0.8 * sstep(0.5, 3.0, u1) + u_tone.w * (1.0 - sstep(-7.0, -2.0, u1));
  float u2 = l1 - MID;
  l1 = MID + u2 + (u_contrast * 0.5 * u2) / (1.0 + (u2 * u2) / 9.0);
  vec3 col = A.rgb * pow(2.0, l1 - lPre);
  if (u_curveOn) col = vec3(curveChannel(col.r, 0), curveChannel(col.g, 1), curveChannel(col.b, 2));
  if (u_colorOn) col = colorStage(col);
  if (u_detail.x != 0.0 || u_detail.y != 0.0) {
    float u3 = logLuma(col) - MID;
    float dc = lPre - (m.z * lPre + m.w);
    col *= pow(2.0, u_detail.x * 0.8 * dc * exp(-(u3 * u3) / 8.0) + u_detail.y * 0.6 * (lPre - blurred));
  }
  outColor = vec4(col, 1.0);
}
`;

const FINISH = `${HEADER}${COMMON}
uniform sampler2D u_dev;
uniform ivec2 u_extOrigin;
uniform ivec2 u_fpOrigin;
uniform ivec2 u_srcSizeI;
uniform vec2 u_outSize;
uniform mat3 u_map;
uniform float u_vignette;
uniform float u_grain;
uniform float u_cells;
uniform float u_rough;
uniform float u_grainColor;
uniform uint u_seed;
out vec4 outColor;

float valueNoise(float x, float y, uint seed) {
  float fx0 = floor(x); float fy0 = floor(y);
  uint ix = uint(int(fx0)); uint iy = uint(int(fy0));
  float fx = x - fx0; float fy = y - fy0;
  float ux = fx * fx * (3.0 - 2.0 * fx);
  float uy = fy * fy * (3.0 - 2.0 * fy);
  float v00 = hashFloat(ix, iy, seed);
  float v10 = hashFloat(ix + 1u, iy, seed);
  float v01 = hashFloat(ix, iy + 1u, seed);
  float v11 = hashFloat(ix + 1u, iy + 1u, seed);
  float top = v00 + (v10 - v00) * ux;
  float bottom = v01 + (v11 - v01) * ux;
  return (top + (bottom - top) * uy) * 2.0 - 1.0;
}

vec3 dev(int x, int y) {
  ivec2 hi = textureSize(u_dev, 0) - 1;
  ivec2 p = clamp(clamp(ivec2(x, y), ivec2(0), u_srcSizeI - 1) - u_fpOrigin, ivec2(0), hi);
  return texelFetch(u_dev, p, 0).rgb;
}

void main() {
  ivec2 o = ivec2(gl_FragCoord.xy) + u_extOrigin;
  vec2 s = (u_map * vec3(vec2(o) + 0.5, 1.0)).xy - 0.5;
  vec2 fl = floor(s);
  vec2 t = s - fl;
  int x0 = int(fl.x); int y0 = int(fl.y);
  vec3 top = dev(x0, y0) * (1.0 - t.x) + dev(x0 + 1, y0) * t.x;
  vec3 bottom = dev(x0, y0 + 1) * (1.0 - t.x) + dev(x0 + 1, y0 + 1) * t.x;
  vec3 col = top * (1.0 - t.y) + bottom * t.y;
  float long_ = max(u_outSize.x, u_outSize.y);
  if (u_vignette != 0.0) {
    float ax = u_outSize.x / long_;
    float ay = u_outSize.y / long_;
    float dx = ((float(o.x) + 0.5) / u_outSize.x - 0.5) * 2.0 * ax;
    float dy = ((float(o.y) + 0.5) / u_outSize.y - 0.5) * 2.0 * ay;
    float d = sqrt(dx * dx + dy * dy) / sqrt(ax * ax + ay * ay);
    col *= pow(2.0, u_vignette * 2.0 * sstep(0.35, 1.0, d));
  }
  if (u_grain > 0.0) {
    float qx = ((float(o.x) + 0.5) / long_) * u_cells;
    float qy = ((float(o.y) + 0.5) / long_) * u_cells;
    float fine = 0.6 * u_rough;
    float n = (1.0 - fine) * valueNoise(qx, qy, u_seed) + fine * valueNoise(qx * 2.07 + 13.1, qy * 2.07 + 7.3, u_seed ^ 0x9e3779b9u);
    float perCell = long_ / u_cells;
    float amp = u_grain * (perCell <= ${glslFloat(GRAIN_KNEE)} ? perCell : 1.0 - ${glslFloat(1 - GRAIN_KNEE)} * exp(-(perCell - ${glslFloat(GRAIN_KNEE)}) / ${glslFloat(1 - GRAIN_KNEE)}));
    float lg = cbrtf(max(lum(col), 0.0));
    float w = 0.2 + 0.8 * clamp(4.0 * lg * (1.0 - lg), 0.0, 1.0);
    if (u_grainColor > 0.0) {
      float g = u_grainColor;
      vec3 own = vec3(${GRAIN_SALT.map((v) => `valueNoise(qx + 31.7, qy + 17.3, u_seed ^ ${v >>> 0}u)`).join(', ')});
      col *= 1.0 + amp * ((1.0 - g) * n + g * own) * w;
    } else {
      col *= 1.0 + amp * n * w;
    }
  }
  outColor = vec4(col, 1.0);
}
`;

const OUTPUT = `${HEADER}${COMMON}
uniform sampler2D u_fin;
uniform ivec2 u_extOrigin;
uniform ivec2 u_outOrigin;
uniform ivec2 u_outSize;
uniform int u_flipHeight;
uniform float u_sharpen;
uniform bool u_clipping;
uniform mat3 u_fromWork;
uniform vec3 u_outLuma;
out vec4 outColor;

vec3 at(int x, int y) {
  ivec2 hi = textureSize(u_fin, 0) - 1;
  return texelFetch(u_fin, clamp(ivec2(x, y) - u_extOrigin, ivec2(0), hi), 0).rgb;
}
vec3 n(int ox, int oy, int dx, int dy) { return at(clamp(ox + dx, 0, u_outSize.x - 1), clamp(oy + dy, 0, u_outSize.y - 1)); }

void main() {
  ivec2 frag = ivec2(gl_FragCoord.xy);
  if (u_flipHeight > 0) frag.y = u_flipHeight - 1 - frag.y;
  ivec2 o = frag + u_outOrigin;
  vec3 c = at(o.x, o.y);
  if (u_sharpen > 0.0) {
    vec3 blur = (4.0 * n(o.x, o.y, 0, 0) + 2.0 * (n(o.x, o.y, -1, 0) + n(o.x, o.y, 1, 0) + n(o.x, o.y, 0, -1) + n(o.x, o.y, 0, 1))
      + n(o.x, o.y, -1, -1) + n(o.x, o.y, 1, -1) + n(o.x, o.y, -1, 1) + n(o.x, o.y, 1, 1)) / 16.0;
    c = c + u_sharpen * (c - blur);
  }
  vec3 rgb = u_fromWork * c;
  float Y = dot(rgb, u_outLuma);
  float mn = min(rgb.r, min(rgb.g, rgb.b));
  if (mn < 0.0) rgb = Y <= 0.0 ? vec3(0.0) : vec3(Y) + (rgb - vec3(Y)) * (Y / (Y - mn));
  float mx = max(rgb.r, max(rgb.g, rgb.b));
  if (u_clipping && mx >= 1.0) { outColor = vec4(255.0, 64.0, 64.0, 255.0) / 255.0; return; }
  if (u_clipping && mx <= ${glslFloat(0.5 / 255 / 12.92)}) { outColor = vec4(64.0, 128.0, 255.0, 255.0) / 255.0; return; }
  uint ux = uint(o.x); uint uy = uint(o.y);
  float dither = (hashFloat(ux, uy, 0x51ed27u) + hashFloat(ux, uy, 0xa3c59ac3u) - 1.0) * 0.5;
  vec3 e = clamp(rgb, 0.0, 1.0);
  e = vec3(linearToSrgb(e.r), linearToSrgb(e.g), linearToSrgb(e.b)) * 255.0 + dither + 0.5;
  outColor = vec4(clamp(floor(e), 0.0, 255.0) / 255.0, 1.0);
}
`;

export type PassName = 'developA' | 'blur' | 'developB' | 'finish' | 'output';

/** The fragment source of every pass. */
export function shaderSources(): Record<PassName, string> {
  return { developA: DEVELOP_A, blur: BLUR, developB: DEVELOP_B, finish: FINISH, output: OUTPUT };
}
