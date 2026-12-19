/**
 * @file glslLocal.ts
 * @description The WebGL2 passes of the local edits, as GLSL ES 3.00 source on glsl.ts's common code. HEAL is heal.ts's `healSpot` for one spot: it writes the spot's rectangle as 8-bit values, reading the picture around the target and around the source from two textures (the same one for the screen proxy, two patches for a full-size export). LOCAL is masks.ts's `localStage`: it reads the mask table (RGBA32F) and the brush layers (two RGBA8 planes) and applies every mask's adjustments after develop B.
 * Used by: gpuRender.ts, the shader-source test.
 */
import { COMMON, glslFloat, HEADER } from './glsl';
import { RING } from './heal';
import { COMPONENT_TEXELS, MASK_TEXELS, OVERLAY, OVERLAY_ALPHA } from './masks';

const HEAL = `${HEADER}${COMMON}
uniform sampler2D u_tgt;
uniform ivec2 u_tgtOrigin;
uniform sampler2D u_from;
uniform ivec2 u_fromOrigin;
uniform ivec2 u_imgSize;
uniform ivec2 u_rectOrigin;
uniform vec4 u_spot;
uniform vec2 u_mix;
uniform ivec2 u_off;
uniform ivec2 u_ring[${RING}];
out vec4 outColor;

vec3 px(sampler2D t, ivec2 origin, ivec2 p) { return texelFetch(t, clamp(p, ivec2(0), u_imgSize - 1) - origin, 0).rgb; }

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) + u_rectOrigin;
  vec3 t = px(u_tgt, u_tgtOrigin, p);
  float d = length(vec2(p) + 0.5 - u_spot.xy) / u_spot.z;
  if (d >= 1.0) { outColor = vec4(t, 1.0); return; }
  float alpha = u_mix.x * (1.0 - sstep(1.0 - u_spot.w, 1.0, d));
  vec3 mem = vec3(0.0);
  if (u_mix.y > 0.5) {
    float sum = 0.0;
    for (int k = 0; k < ${RING}; k++) {
      ivec2 b = u_ring[k];
      vec3 diff = vec3(0.0);
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          ivec2 q = b + ivec2(dx, dy);
          diff += (px(u_tgt, u_tgtOrigin, q) - px(u_from, u_fromOrigin, q + u_off)) / 9.0;
        }
      }
      vec2 e = vec2(p - b);
      float w = 1.0 / (dot(e, e) + 1.0);
      sum += w;
      mem += w * diff;
    }
    mem /= sum;
  }
  vec3 v = px(u_from, u_fromOrigin, p + u_off) + mem;
  vec3 o = clamp(t + (v - t) * alpha, 0.0, 1.0);
  outColor = vec4(floor(o * 255.0 + 0.5) / 255.0, 1.0);
}
`;

const LOCAL = `${HEADER}${COMMON}
uniform sampler2D u_dev;
uniform sampler2D u_a;
uniform sampler2D u_coeffs;
uniform sampler2D u_masks;
uniform sampler2D u_brush0;
uniform sampler2D u_brush1;
uniform ivec2 u_fpOrigin;
uniform vec2 u_srcSize;
uniform int u_count;
uniform int u_overlay;
out vec4 outColor;

const vec3 OVERLAY = vec3(${OVERLAY.map(glslFloat).join(', ')});

vec4 T(int i) { return texelFetch(u_masks, ivec2(i, 0), 0); }

float brushAt(int layer, ivec2 local) {
  if (layer < 0) return 0.0;
  vec4 v = layer < 4 ? texelFetch(u_brush0, local, 0) : texelFetch(u_brush1, local, 0);
  return v[layer & 3];
}

float componentValue(int ct, vec2 s, vec3 lab, ivec2 local) {
  vec4 h = T(ct);
  vec4 p = T(ct + 1);
  vec4 q = T(ct + 2);
  int kind = int(h.x + 0.5);
  float v = 0.0;
  if (kind == 1) {
    vec2 d = p.zw - p.xy;
    float len = max(dot(d, d), 1e-6);
    v = 1.0 - sstep(0.0, 1.0, dot(s - p.xy, d) / len);
  } else if (kind == 2) {
    vec2 u = s - p.xy;
    float X = (u.x * q.x + u.y * q.y) / p.z;
    float Y = (-u.x * q.y + u.y * q.x) / p.w;
    v = 1.0 - sstep(1.0 - q.z, 1.0, sqrt(X * X + Y * Y));
  } else if (kind == 3) {
    v = brushAt(int(floor(h.w + 0.5)), local);
  } else if (kind == 4) {
    v = sstep(p.x - p.z, p.x, lab.x) * (1.0 - sstep(p.y, p.y + p.z, lab.x));
  } else if (kind == 5) {
    vec3 d = vec3(lab.y - p.y, lab.z - p.z, 0.5 * (lab.x - p.x));
    v = 1.0 - sstep(p.w * 0.5, p.w, length(d));
  }
  return h.z > 0.5 ? 1.0 - v : v;
}

void main() {
  ivec2 local = ivec2(gl_FragCoord.xy);
  vec3 col = texelFetch(u_dev, local, 0).rgb;
  float lPre = texelFetch(u_a, local, 0).a;
  vec2 s = vec2(local + u_fpOrigin) + 0.5;
  vec4 m = sampleMap(u_coeffs, vec2(local + u_fpOrigin), u_srcSize);
  vec3 lab = oklab(col);
  float shown = 0.0;
  for (int i = 0; i < u_count; i++) {
    int hb = i * ${MASK_TEXELS};
    vec4 h0 = T(hb);
    int n = int(h0.x + 0.5);
    int start = int(h0.w + 0.5);
    float mv = 0.0;
    for (int j = 0; j < n; j++) {
      int ct = start + j * ${COMPONENT_TEXELS};
      float v = componentValue(ct, s, lab, local);
      int op = int(T(ct).y + 0.5);
      if (j == 0) mv = v;
      else if (op == 0) mv = max(mv, v);
      else if (op == 1) mv *= 1.0 - v;
      else mv *= v;
    }
    if (h0.y > 0.5) mv = 1.0 - mv;
    float w = mv * h0.z;
    if (i == u_overlay) shown = w;
    if (w <= 0.0) continue;
    vec4 h1 = T(hb + 1);
    vec4 h2 = T(hb + 2);
    if (h2.z > 0.5) {
      vec3 wb = vec3(dot(T(hb + 3).xyz, col), dot(T(hb + 4).xyz, col), dot(T(hb + 5).xyz, col));
      col = col + (wb - col) * w;
    }
    float l = logLuma(col) + h1.x * w;
    float u = m.x * lPre + m.y + (l - lPre) - MID;
    float dl = h1.x * w + w * (h1.z * 1.2 * sstep(-0.5, 2.5, u) + h1.w * 1.2 * (1.0 - sstep(-5.0, 0.5, u)));
    float u2 = l - MID;
    dl += (w * h1.y * 0.5 * u2) / (1.0 + (u2 * u2) / 9.0);
    dl += w * h2.y * 0.8 * (lPre - (m.z * lPre + m.w)) * exp(-(u2 * u2) / 8.0);
    col *= pow(2.0, dl);
    if (h2.x != 0.0) {
      float sat = max(0.0, 1.0 + h2.x * w);
      vec3 lab2 = oklab(col);
      col = fromLab(vec3(lab2.x, lab2.yz * sat));
    }
  }
  if (shown > 0.0) col = col + (OVERLAY - col) * (${glslFloat(OVERLAY_ALPHA)} * shown);
  outColor = vec4(col, 1.0);
}
`;

export type LocalPassName = 'heal' | 'local';

export function localShaderSources(): Record<LocalPassName, string> {
  return { heal: HEAL, local: LOCAL };
}
