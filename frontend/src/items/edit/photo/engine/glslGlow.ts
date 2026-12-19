/**
 * @file glslGlow.ts
 * @description The WebGL2 passes of the glows (glow.ts written again in GLSL; change both together): GRID averages the source pixels of each glow-grid cell after white balance, exposure and dehaze into one of the three glow sources, REDUCE is the pyramid's 2 × 2 box reduction and GBLUR one direction of the separable Gaussian. Develop A samples the blurred levels and adds the glows (GLOW_APPLY in glsl.ts).
 * Used by: gpuGlow.ts, the shader-source test.
 */
import { GLOW_MAX_RADIUS, GLOW_MAX_SPAN } from './glow';
import { COMMON, GLOW_SOURCES, glslFloat, HEADER } from './glsl';
import { T_MIN } from './dehaze';

const GRID = `${HEADER}${COMMON}${GLOW_SOURCES}
uniform sampler2D u_src;
uniform sampler2D u_haze;
uniform ivec2 u_srcSizeI;
uniform ivec2 u_grid;
uniform mat3 u_toWork;
uniform mat3 u_fromWork;
uniform mat3 u_wb;
uniform float u_exposure;
uniform float u_dehaze;
uniform vec3 u_air;
uniform int u_mode;
uniform float u_threshold;
uniform float u_clip;
out vec4 outColor;

int cellStart(int i, int n, int N) {
  int num = 2 * i * N - n;
  return num <= 0 ? 0 : (num + 2 * n - 1) / (2 * n);
}

vec3 source(vec3 c) {
  if (u_mode == 1) return max(c, vec3(0.0));
  if (u_mode == 2) return bloomSource(c);
  return halSource(c, u_threshold, u_clip, u_fromWork);
}

void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  int x0 = cellStart(cell.x, u_grid.x, u_srcSizeI.x);
  int x1 = cellStart(cell.x + 1, u_grid.x, u_srcSizeI.x);
  int y0 = cellStart(cell.y, u_grid.y, u_srcSizeI.y);
  int y1 = cellStart(cell.y + 1, u_grid.y, u_srcSizeI.y);
  vec3 sum = vec3(0.0);
  vec2 size = vec2(u_srcSizeI);
  for (int dy = 0; dy < ${GLOW_MAX_SPAN}; dy++) {
    int y = y0 + dy;
    if (y >= y1) break;
    for (int dx = 0; dx < ${GLOW_MAX_SPAN}; dx++) {
      int x = x0 + dx;
      if (x >= x1) break;
      vec3 s = texelFetch(u_src, ivec2(x, y), 0).rgb;
      vec3 c = (u_wb * (u_toWork * vec3(srgbToLinear(s.r), srgbToLinear(s.g), srgbToLinear(s.b)))) * u_exposure;
      if (u_dehaze != 0.0) {
        float t = sampleMap(u_haze, vec2(float(x), float(y)), size).r;
        if (u_dehaze > 0.0) {
          float ta = max(${glslFloat(T_MIN)}, 1.0 - u_dehaze * (1.0 - t));
          c = max((c - u_air) / ta + u_air, vec3(0.0));
        } else {
          c = c + (u_air - c) * (-u_dehaze * (0.35 + 0.4 * (1.0 - t)));
        }
      }
      sum += source(c);
    }
  }
  outColor = vec4(sum / float(max(1, (x1 - x0) * (y1 - y0))), 1.0);
}
`;

const REDUCE = `${HEADER}
uniform sampler2D u_in;
out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  ivec2 hi = textureSize(u_in, 0) - 1;
  ivec2 q = min(p + 1, hi);
  vec3 s = texelFetch(u_in, p, 0).rgb + texelFetch(u_in, ivec2(q.x, p.y), 0).rgb + texelFetch(u_in, ivec2(p.x, q.y), 0).rgb + texelFetch(u_in, q, 0).rgb;
  outColor = vec4(s * 0.25, 1.0);
}
`;

const GBLUR = `${HEADER}
uniform sampler2D u_in;
uniform ivec2 u_dir;
uniform int u_radius;
uniform float u_kernel[${GLOW_MAX_RADIUS + 1}];
out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 hi = textureSize(u_in, 0) - 1;
  vec3 s = vec3(0.0);
  for (int k = -${GLOW_MAX_RADIUS}; k <= ${GLOW_MAX_RADIUS}; k++) {
    if (k < -u_radius || k > u_radius) continue;
    s += u_kernel[abs(k)] * texelFetch(u_in, clamp(p + u_dir * k, ivec2(0), hi), 0).rgb;
  }
  outColor = vec4(s, 1.0);
}
`;

export type GlowPassName = 'glowGrid' | 'glowReduce' | 'glowBlur';

/** The fragment source of every glow pass. */
export function glowShaderSources(): Record<GlowPassName, string> {
  return { glowGrid: GRID, glowReduce: REDUCE, glowBlur: GBLUR };
}
