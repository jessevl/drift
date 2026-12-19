/**
 * @file fixtures.ts
 * @description Synthetic test pictures for the photo editor's tests and the looks contact sheet: a portrait-like scene (skin patch, cloth, sky, foliage, a bright window, deep shadow) and colour ramps, generated from a seed so every run sees the same pixels. Real photos cannot be committed for licence reasons; these cover the hues and tones the guardrails check.
 * Used by: the engine tests, the looks guardrail tests, `make looks-sheet`.
 */
import type { Rgba8 } from './cpuRender';
import { hashFloat } from './pixel';

/** Skin tones in 8-bit sRGB, from light to deep, used for the skin patch and measured by the guardrails. */
export const SKIN_TONES: [number, number, number][] = [
  [233, 196, 170],
  [214, 168, 138],
  [190, 140, 108],
  [160, 110, 80],
  [120, 80, 58],
  [86, 58, 42],
];

/** The skin patch of fixture scenes: a rectangle (fractions) whose pixels are all skin. */
export const SKIN_RECT = { x: 0.35, y: 0.3, w: 0.3, h: 0.3 };

export interface Scene {
  name: string;
  /** Background gradient top and bottom, sky and foliage tints, the skin tone index, the overall exposure in stops. */
  top: [number, number, number];
  bottom: [number, number, number];
  cloth: [number, number, number];
  skin: number;
  light: number;
}

export const SCENES: Scene[] = [
  { name: 'Portrait, afternoon backlight', top: [185, 199, 207], bottom: [122, 109, 94], cloth: [94, 110, 124], skin: 1, light: 0 },
  { name: 'Portrait, shade', top: [150, 170, 190], bottom: [70, 90, 60], cloth: [160, 60, 50], skin: 2, light: -0.5 },
  { name: 'Portrait, tungsten room', top: [200, 150, 100], bottom: [90, 60, 40], cloth: [60, 70, 120], skin: 0, light: -0.3 },
  { name: 'Street, overcast', top: [200, 205, 210], bottom: [80, 80, 85], cloth: [200, 180, 60], skin: 3, light: 0.2 },
  { name: 'Beach, noon', top: [90, 160, 230], bottom: [230, 210, 170], cloth: [40, 150, 160], skin: 4, light: 0.4 },
  { name: 'Forest, dappled', top: [120, 170, 90], bottom: [40, 60, 30], cloth: [220, 120, 40], skin: 5, light: -0.2 },
];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A scene as an 8-bit RGBA picture of w × h, with a little seeded noise so filters see texture. */
export function sceneImage(scene: Scene, w = 96, h = 120, seed = 7): Rgba8 {
  const data = new Uint8ClampedArray(w * h * 4);
  const skin = SKIN_TONES[scene.skin] ?? [200, 150, 120];
  const gain = Math.pow(2, scene.light / 2.2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) / w;
      const fy = (y + 0.5) / h;
      let c: [number, number, number] = [lerp(scene.top[0], scene.bottom[0], fy), lerp(scene.top[1], scene.bottom[1], fy), lerp(scene.top[2], scene.bottom[2], fy)];
      if (fy > 0.7) c = scene.cloth;
      if (fx > 0.82 && fy < 0.25) c = [252, 250, 245]; // a bright window
      if (fx < 0.1 && fy > 0.85) c = [12, 10, 9]; // deep shadow
      const inSkin = fx >= SKIN_RECT.x && fx < SKIN_RECT.x + SKIN_RECT.w && fy >= SKIN_RECT.y && fy < SKIN_RECT.y + SKIN_RECT.h;
      if (inSkin) c = skin;
      const noise = inSkin ? 0 : (hashFloat(x, y, seed) - 0.5) * 6;
      const i = (y * w + x) * 4;
      data[i] = c[0] * gain + noise;
      data[i + 1] = c[1] * gain + noise;
      data[i + 2] = c[2] * gain + noise;
      data[i + 3] = 255;
    }
  }
  return { w, h, data };
}

/** A hue ramp: every hue at three chromas and three lightness levels, for the band and chroma checks. */
export function hueRamp(w = 72, h = 18): Rgba8 {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const hue = (x / w) * 360;
      const row = Math.floor((y / h) * 9);
      const chroma = [0.35, 0.6, 0.85][row % 3] ?? 0.5;
      const light = [0.35, 0.55, 0.75][Math.floor(row / 3)] ?? 0.5;
      // HSL to RGB.
      const k = (n: number) => (n + hue / 30) % 12;
      const a = chroma * Math.min(light, 1 - light);
      const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
      const i = (y * w + x) * 4;
      data[i] = Math.round(f(0) * 255);
      data[i + 1] = Math.round(f(8) * 255);
      data[i + 2] = Math.round(f(4) * 255);
      data[i + 3] = 255;
    }
  }
  return { w, h, data };
}

/**
 * A dusk street for the glows, with every kind of light halation must tell apart: a twilight sky that is bright near
 * the horizon but not blown, a darker facade with warm lit windows (bright, not clipped), a white wall in light (not
 * clipped), three street lamps of a few pixels and a sun glint on a car (clipped point sources), a red and a blue neon
 * tube (one channel clipped), a blown shop window (a large clipped area) and a lit face. The lights have soft edges, as a
 * lens draws them. Not one of the guardrail scenes; the contact sheet shows the glows on it.
 */
export function nightImage(w = 240, h = 160, seed = 11): Rgba8 {
  const data = new Uint8ClampedArray(w * h * 4);
  const lamps = [
    [0.18, 0.3],
    [0.52, 0.26],
    [0.86, 0.32],
  ];
  const r = Math.max(1.5, w * 0.012);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = (x + 0.5) / w;
      const fy = (y + 0.5) / h;
      // Deep blue overhead to a bright, warm twilight at the horizon.
      const t = Math.min(1, fy / 0.45) ** 2;
      let c: [number, number, number] = [lerp(14, 236, t), lerp(18, 214, t), lerp(42, 196, t)];
      if (fy > 0.45) c = [40, 34, 30];
      if (fy > 0.45 && fy < 0.62 && Math.floor(fx * 12) % 3 === 1) c = [235, 170, 90];
      if (fy > 0.62 && fx < 0.12) c = [226, 222, 214];
      if (fy > 0.66 && fy < 0.68 && fx > 0.15 && fx < 0.28) c = [255, 40, 110];
      if (fy > 0.72 && fy < 0.74 && fx > 0.15 && fx < 0.28) c = [40, 120, 255];
      if (fy > 0.68 && fy < 0.9 && fx > 0.62 && fx < 0.94) c = [255, 253, 246];
      if (fx > 0.3 && fx < 0.42 && fy > 0.62 && fy < 0.86) c = (SKIN_TONES[2] ?? [190, 140, 108]).map((v) => v * 0.8) as [number, number, number];
      if (fy > 0.9 && fx > 0.44 && fx < 0.6) c = [52, 56, 62];
      // Lights have soft edges, as a lens draws them: full inside the radius, fading out over a pixel and a half.
      const light = (d: number, radius: number, rgb: [number, number, number]) => {
        const k = Math.min(1, Math.max(0, (radius + 1.5 - d) / 1.5));
        if (k > 0) c = [lerp(c[0], rgb[0], k), lerp(c[1], rgb[1], k), lerp(c[2], rgb[2], k)];
      };
      light(Math.hypot((fx - 0.5) * w, (fy - 0.93) * h), Math.max(0.5, r * 0.4), [255, 255, 255]);
      for (const [lx, ly] of lamps) light(Math.hypot((fx - (lx ?? 0)) * w, (fy - (ly ?? 0)) * h), r, [255, 252, 240]);
      const noise = (hashFloat(x, y, seed) - 0.5) * 4;
      const i = (y * w + x) * 4;
      data[i] = c[0] + noise;
      data[i + 1] = c[1] + noise;
      data[i + 2] = c[2] + noise;
      data[i + 3] = 255;
    }
  }
  return { w, h, data };
}
