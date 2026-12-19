#!/usr/bin/env node
/**
 * @file looks-import.mjs
 * @description Converts the chosen Lightroom presets of EmulsionPresets (third_party/emulsion-presets, MIT, pinned
 * commit) into the photo editor's film looks, `shared/looks/<slug>.json` (`make looks-import`). Each file keeps the
 * source file, the commit and the original Lightroom values next to the editor values they became, so the conversion
 * can be checked and run again. Then run `make gen`.
 *
 * A look is a set of the editor's own slider values: applying one writes them into the recipe, where they stay visible
 * and editable. The conversion, setting by setting (the editor's sliders are built on Lightroom's ranges, so most are
 * one to one):
 *
 * - Treatment Monochrome (or ConvertToGrayscale, or the Adobe Monochrome look) → profile `mono`; the Adobe Vivid look →
 *   `vivid`; Adobe Color → `color` (the editor works on rendered pictures, where Adobe Color is the photo as it is).
 * - Exposure2012 (stops), Contrast2012, Highlights2012, Shadows2012, Whites2012, Blacks2012 → Light, one to one.
 * - Vibrance, Saturation → Color, one to one.
 * - Hue/Saturation/LuminanceAdjustment × the eight bands → the colour mixer, one to one. Both run Red, Orange, Yellow,
 *   Green, Aqua, Blue, Purple, Magenta and move a band towards the next one for a positive hue (STYLEGUIDE.md, "Hue axis
 *   directions"); the editor's ±100 is ±30° of OkLCh hue.
 * - GrayMixer × the eight bands → the B&W mixer, one to one.
 * - ColorGrade{Shadow,Midtone,Highlight,Global}{Hue,Sat,Lum}, Blending, Balance → Color grading. Sat, Lum, Blending and
 *   Balance are one to one; Lightroom's hue is the angle of its colour wheel (red 0°, yellow 60°, green 120°, blue
 *   240°, as HSV), the editor's is OkLCh hue, so a hue becomes the OkLCh hue of the sRGB colour at that HSV angle.
 * - ToneCurvePV2012 and its Red, Green and Blue curves (0–255) → the point curves (0–1). Lightroom joins the points
 *   with a natural cubic spline (C2, zero curvature at the ends, as the DNG SDK's dng_spline_solver); the editor uses a
 *   monotone cubic, so the converter adds the spline's midpoint between each pair of points, which keeps the editor's
 *   curve within 1/255 of Lightroom's.
 * - GrainAmount, GrainSize, GrainRoughness → Grain, one to one. Clarity2012, Texture, Dehaze, PostCropVignetteAmount,
 *   Sharpness → Effects, one to one.
 * - WhiteBalance Custom with Temperature (K) and Tint (the Creative presets): a look never changes the photo's own white
 *   balance, so the shift from daylight (5500 K, tint 0) becomes per-channel gains on the point curves' outputs: the
 *   gains of a von Kries adaptation in linear sRGB from the preset's light to daylight (Kim et al.'s Planckian locus;
 *   a tint step is 0.0002 Δuv towards magenta, the editor's own tint step), the largest made 1 so nothing clips, and
 *   taken to the curves' sRGB-encoded values with the power 1/2.2.
 * - The shape of the post-crop vignette (Feather, Midpoint, Roundness, Style, HighlightContrast) and the sharpening's
 *   detail settings (Radius, Detail, EdgeMasking) have no editor control (the editor's vignette has one shape and its
 *   sharpening one radius); they are listed under `ignored` in the look file.
 * - LuminanceSmoothing must be 0 (the editor has no noise reduction). Any other setting that is not at its neutral
 *   value stops the conversion, so nothing is dropped silently.
 *
 * Effects the presets do not have (halation, bloom, colour grain) and the reasoning behind each look's film character
 * come from scripts/looks-overlay.json, merged into the look's settings and written as its `notes`; a creative look's
 * overlay may also adapt Lightroom settings of its preset before the conversion (`adapt`, recorded as `adapted`). The
 * overlay is the only hand-written part, so the output stays reproducible.
 *
 * A look the overlay retires (`retired`: the id of the offered look it renders nearly the same as, measured as mean
 * ΔE2000 on the fixtures) is converted like the others but written to `shared/looks/retired/`: the editor still knows
 * it, so a recipe saved with it keeps its name and Amount, but the picker does not offer it.
 *
 * Used by: `make looks-import`, scripts/looks-import.test.mjs.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE = {
  project: 'EmulsionPresets',
  url: 'https://github.com/peva3/EmulsionPresets',
  commit: '0cdb71c60603867a046bc92c63617feec7894dd1',
  license: 'MIT',
};

/** The chosen presets, in the picker's order: file under Presets/, slug, group, display name and a one-line note. */
export const SELECTION = [
  ['Color-Negative/Kodak Portra 160', 'negative', 'Very soft contrast, pastel colour, true skin.'],
  ['Color-Negative/Kodak Portra 400', 'negative', 'Warm and open, olive greens, flattering skin.'],
  ['Color-Negative/Kodak Portra 800', 'negative', 'Warm low-light portrait film, muted greens.'],
  ['Color-Negative/Kodak Gold 200', 'negative', 'Golden consumer warmth, rich yellows.'],
  ['Color-Negative/Kodak Ektar 100', 'negative', 'Saturated and contrasty, almost grainless.'],
  ['Color-Negative/Kodak Ultramax 400', 'negative', 'Punchy, warm everyday colour.'],
  ['Color-Negative/Kodak ColorPlus 200', 'negative', 'Budget warmth with a yellow-red lean.'],
  ['Color-Negative/Fuji Superia X-TRA 400', 'negative', 'Punchy greens, green-tinged shadows.'],
  ['Color-Negative/Fujifilm Pro 400H', 'negative', 'Cool, airy pastels and minty greens.'],
  ['Color-Negative/Fujicolor C200', 'negative', 'Light and cheerful, cool green shadows.'],
  ['Color-Negative/CineStill-50D', 'negative', 'Clean daylight cinema film, restrained colour.', 'CineStill 50D'],
  ['Creative/Cinestill 800T', 'negative', 'Tungsten cinema film: matte blacks, cold shadows.', 'CineStill 800T'],
  ['Color-Negative/Fujifilm Classic Chrome', 'negative', 'Muted documentary colour, firm contrast.'],
  ['Color-Negative/Fujifilm Classic Negative', 'negative', 'Hard tones, muted colour, cyan shadows.'],
  ['Slide/Fuji Velvia 50', 'slide', 'Intense landscape colour, deep blacks.'],
  ['Slide/Fuji Provia 100F', 'slide', 'Neutral, clean slide rendering.'],
  ['Slide/Fuji Astia 100F', 'slide', 'Soft-contrast slide film, kind to skin.'],
  ['Slide/Kodachrome 64', 'slide', 'Rich reds and blues, dense shadows.'],
  ['Slide/Kodak Ektachrome E100', 'slide', 'Clean, cool-neutral modern slide.'],
  ['Black-White/Kodak Tri-X 400', 'mono', 'Punchy midtones and strong grain.'],
  ['Black-White/Ilford HP5 Plus', 'mono', 'Gentle tones with a faint warm and cool split.'],
  ['Black-White/Kodak T-Max 100', 'mono', 'Fine grain, crisp modern tones.'],
  ['Black-White/Ilford Delta 3200', 'mono', 'Low contrast, lifted blacks, heavy grain.'],
  ['Black-White/Fujifilm Acros', 'mono', 'Smooth tones, very fine grain.'],
  ['Black-White/Ilford Pan F Plus 50', 'mono', 'Fine grain and deep blacks.'],
  ['Black-White/Ilford FP4 Plus 125', 'mono', 'Classic fine grain, creamy midtones.'],
  ['Geographic/Byron Bay Surf', 'creative', 'Warm, airy coastal light with soft lifted shadows.', 'California'],
  ['Seasonal/Golden Hour Endless', 'creative', 'Low golden sun: warm highlights and glowing skin.', 'Golden Hour'],
  ['Creative/Matte Fade', 'creative', 'Soft matte blacks with a gentle warm fade.', 'Soft Matte'],
  ['Geographic/Nordic Minimal', 'creative', 'Cool, quiet and muted, with clean whites.', 'Nordic'],
  ['Geographic/Italian Riviera', 'creative', 'Sunny Mediterranean warmth and rich blues.', 'Riviera'],
  ['Seasonal/Fresh Pastel', 'creative', 'Bright, airy pastels with softened greens.', 'Pastel'],
  ['Decade/Earth Tones', 'creative', 'Warm earthy seventies palette, muted greens.', 'Seventies'],
  ['Creative/Fujifilm-Eterna-Bleach-Bypass', 'creative', 'Silvery desaturated contrast, a cinema classic.', 'Bleach Bypass'],
  ['Creative/Cinematic Dream Look', 'creative', 'Pro-Mist glow: soft highlights, gentle contrast.', 'Diffusion'],
  ['Creative/Deep-Moody-Shadow', 'creative', 'Dark, cool and subdued, with deep shadows.', 'Moody'],
].map(([file, group, note, name], i) => ({ file: `Presets/${file}.xmp`, group, note, name, order: i + 1 }));

const BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
const WHEELS = [
  ['Shadow', 'shadows'],
  ['Midtone', 'midtones'],
  ['Highlight', 'highlights'],
  ['Global', 'global'],
];
const CURVES = [
  ['ToneCurvePV2012', 'rgb'],
  ['ToneCurvePV2012Red', 'r'],
  ['ToneCurvePV2012Green', 'g'],
  ['ToneCurvePV2012Blue', 'b'],
];

/** Settings that only describe the preset, never the picture. */
const METADATA = new Set([
  'PresetType', 'Cluster', 'UUID', 'SupportsAmount', 'SupportsColor', 'SupportsMonochrome', 'SupportsHighDynamicRange',
  'SupportsNormalDynamicRange', 'SupportsSceneReferred', 'SupportsOutputReferred', 'RequiresRenditionBehavior', 'Name',
  'ProcessVersion', 'HasSettings', 'Treatment', 'ConvertToGrayscale',
]);

/** Settings without an editor control that only shape another one (see the header); recorded as `ignored`. */
const IGNORED = new Set([
  'PostCropVignetteFeather', 'PostCropVignetteMidpoint', 'PostCropVignetteRoundness', 'PostCropVignetteStyle',
  'PostCropVignetteHighlightContrast', 'SharpenRadius', 'SharpenDetail', 'SharpenEdgeMasking',
]);

/** The white balance settings, converted to curve gains. */
const WHITE_BALANCE = new Set(['WhiteBalance', 'Temperature', 'Tint']);

const NUMERIC = [
  'Exposure2012', 'Contrast2012', 'Highlights2012', 'Shadows2012', 'Whites2012', 'Blacks2012', 'Vibrance', 'Saturation',
  'Clarity2012', 'Texture', 'Dehaze', 'PostCropVignetteAmount', 'Sharpness', 'LuminanceSmoothing', 'GrainAmount',
  'GrainSize', 'GrainRoughness', 'ColorGradeBlending', 'ColorGradeBalance',
  ...BANDS.flatMap((b) => [`HueAdjustment${b}`, `SaturationAdjustment${b}`, `LuminanceAdjustment${b}`, `GrayMixer${b}`]),
  ...WHEELS.flatMap(([w]) => [`ColorGrade${w}Hue`, `ColorGrade${w}Sat`, `ColorGrade${w}Lum`]),
];

/** Lightroom's values where a preset leaves a setting out (the ones the editor maps; grading blending is 50, grain size 25 and roughness 50). */
const LIGHTROOM_DEFAULTS = { ColorGradeBlending: 50, GrainSize: 25, GrainRoughness: 50 };

const decodeEntities = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The attributes of an XML start tag, as name → text. */
function attributes(tag) {
  const out = {};
  for (const m of tag.matchAll(/([A-Za-z_][\w:.-]*)="([^"]*)"/g)) out[m[1]] = decodeEntities(m[2]);
  return out;
}

/**
 * A preset's settings: the main description's `crs:` attributes (prefix dropped), the look's name and amount, and the
 * four point curves as [x, y] pairs. Only the shape the presets use is read; anything unexpected throws.
 */
export function parseXmp(text) {
  const tags = [...text.matchAll(/<rdf:Description\b[^>]*>/g)].map((m) => attributes(m[0]));
  const main = tags.find((t) => t['rdf:about'] === '');
  if (!main) throw new Error('no rdf:Description with rdf:about=""');
  const crs = {};
  for (const [k, v] of Object.entries(main)) if (k.startsWith('crs:')) crs[k.slice(4)] = v;
  const lookStart = text.indexOf('<crs:Look>');
  const lookEnd = text.indexOf('</crs:Look>');
  let look = null;
  if (lookStart >= 0 && lookEnd > lookStart) {
    const inner = text.slice(lookStart, lookEnd).match(/<rdf:Description\b[^>]*>/);
    if (!inner) throw new Error('crs:Look without a description');
    const a = attributes(inner[0]);
    look = { name: a['crs:Name'] ?? '', amount: Number(a['crs:Amount'] ?? '1') };
  }
  const curves = {};
  for (const [tag] of CURVES) {
    const m = text.match(new RegExp(`<crs:${tag}>\\s*<rdf:Seq>([\\s\\S]*?)</rdf:Seq>\\s*</crs:${tag}>`));
    if (!m) continue;
    curves[tag] = [...m[1].matchAll(/<rdf:li>([^<]*)<\/rdf:li>/g)].map((li) => {
      const [x, y] = li[1].split(',').map((s) => Number(s.trim()));
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`${tag}: bad point "${li[1]}"`);
      return [x, y];
    });
  }
  return { crs, look, curves };
}

// --- Colour: Lightroom's wheel hue to OkLCh hue ------------------------------------------------------------------------

const srgbToLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** OkLCh hue (degrees) of an sRGB colour (Björn Ottosson's OkLab, public domain). */
function oklchHue(r, g, b) {
  const [R, G, B] = [r, g, b].map(srgbToLinear);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(Bb, A) * 180) / Math.PI;
  return h < 0 ? h + 360 : h;
}

/** Lightroom's colour-wheel hue (an HSV angle) as OkLCh hue: the hue of the fully saturated sRGB colour at that angle. */
export function wheelHueToOklch(hue) {
  const h = (((hue % 360) + 360) % 360) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6];
  return Math.round(oklchHue(r, g, b) * 10) / 10;
}

// --- White balance: a custom light as curve gains ---------------------------------------------------------------------

/** The daylight a custom white balance is taken relative to. */
export const DAYLIGHT_K = 5500;
const DUV_PER_TINT = 0.0002;

/** A point of the Planckian locus (Kim et al. 2002) as CIE xy (the editor's color.ts planckXY). */
function planckXY(kelvin) {
  const T = Math.min(25000, Math.max(1667, kelvin));
  const t1 = 1e3 / T;
  const t2 = 1e6 / (T * T);
  const t3 = 1e9 / (T * T * T);
  const x = T <= 4000 ? -0.2661239 * t3 - 0.234358 * t2 + 0.8776956 * t1 + 0.17991 : -3.0258469 * t3 + 2.1070379 * t2 + 0.2226347 * t1 + 0.24039;
  let y;
  if (T <= 2222) y = -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683;
  else if (T <= 4000) y = -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867;
  else y = 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  return [x, y];
}

/** The linear sRGB colour (luminance 1) of a light at kelvin, moved by tint steps off the locus (positive: greener). */
function lightRgb(kelvin, tint) {
  const uv = ([x, y]) => [(4 * x) / (-2 * x + 12 * y + 3), (6 * y) / (-2 * x + 12 * y + 3)];
  const p = uv(planckXY(kelvin));
  const q = uv(planckXY(1e6 / (1e6 / kelvin + 1)));
  let [nx, ny] = [-(q[1] - p[1]), q[0] - p[0]];
  const len = Math.hypot(nx, ny);
  [nx, ny] = ny < 0 ? [-nx / len, -ny / len] : [nx / len, ny / len];
  const u = p[0] + nx * tint * DUV_PER_TINT;
  const v = p[1] + ny * tint * DUV_PER_TINT;
  const d = 2 * u - 8 * v + 4;
  const [x, y] = [(3 * u) / d, (2 * v) / d];
  const [X, Y, Z] = [x / y, 1, (1 - x - y) / y];
  return [3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z];
}

/**
 * The curve gains (R, G, B, on sRGB-encoded values, the largest 1) of a preset's custom white balance: what rendering
 * a daylight scene as lit by `kelvin` and `tint` does to it. A higher temperature warms, a positive tint turns magenta.
 */
export function whiteBalanceGains(kelvin, tint) {
  const day = lightRgb(DAYLIGHT_K, 0);
  const light = lightRgb(kelvin, tint);
  const g = day.map((v, i) => v / light[i]);
  const top = Math.max(...g);
  return g.map((v) => round((v / top) ** (1 / 2.2), 4));
}

// --- Curves ---------------------------------------------------------------------------------------------------------

/** Lightroom's curve through the points: the natural cubic spline (C2, zero second derivative at both ends). */
export function naturalSpline(points) {
  const n = points.length;
  const x = points.map((p) => p[0]);
  const y = points.map((p) => p[1]);
  if (n < 3) return (t) => y[0] + ((y[n - 1] - y[0]) * (t - x[0])) / (x[n - 1] - x[0]);
  const h = x.slice(1).map((v, i) => v - x[i]);
  const alpha = [0];
  for (let i = 1; i < n - 1; i++) alpha[i] = (3 / h[i]) * (y[i + 1] - y[i]) - (3 / h[i - 1]) * (y[i] - y[i - 1]);
  const l = [1];
  const mu = [0];
  const z = [0];
  for (let i = 1; i < n - 1; i++) {
    l[i] = 2 * (x[i + 1] - x[i - 1]) - h[i - 1] * mu[i - 1];
    mu[i] = h[i] / l[i];
    z[i] = (alpha[i] - h[i - 1] * z[i - 1]) / l[i];
  }
  const c = new Array(n).fill(0);
  const b = [];
  const d = [];
  for (let j = n - 2; j >= 0; j--) {
    c[j] = z[j] - mu[j] * c[j + 1];
    b[j] = (y[j + 1] - y[j]) / h[j] - (h[j] * (c[j + 1] + 2 * c[j])) / 3;
    d[j] = (c[j + 1] - c[j]) / (3 * h[j]);
  }
  return (t) => {
    let i = 0;
    while (i < n - 2 && t > x[i + 1]) i++;
    const dx = t - x[i];
    return y[i] + b[i] * dx + c[i] * dx * dx + d[i] * dx * dx * dx;
  };
}

const round = (v, digits) => Math.round(v * 10 ** digits) / 10 ** digits;

/** A Lightroom curve (0–255) as the editor's points (0–1), with the spline's midpoints added between Lightroom's points. */
export function convertCurve(points) {
  const pts = (points ?? [[0, 0], [255, 255]]).map(([x, y]) => [x / 255, y / 255]).sort((a, b) => a[0] - b[0]);
  const identity = pts.every(([x, y]) => Math.abs(x - y) < 1e-9);
  if (identity) return [[0, 0], [1, 1]];
  const spline = naturalSpline(pts);
  const out = [];
  pts.forEach((p, i) => {
    out.push(p);
    const next = pts[i + 1];
    if (next) {
      const xm = (p[0] + next[0]) / 2;
      out.push([xm, Math.min(1, Math.max(0, spline(xm)))]);
    }
  });
  return out.map(([x, y]) => [round(x, 4), round(y, 4)]);
}

// --- The conversion -------------------------------------------------------------------------------------------------

const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A preset's settings as a look file: its source, the Lightroom values read, and the editor values they become. */
export function convertPreset(parsed, entry) {
  const { crs, look, curves } = parsed;
  const ignored = [];
  for (const [k, v] of Object.entries(crs)) {
    if (METADATA.has(k) || NUMERIC.includes(k) || WHITE_BALANCE.has(k)) continue;
    if (IGNORED.has(k)) {
      ignored.push(k);
      continue;
    }
    throw new Error(`${entry.file}: setting ${k}="${v}" is not one the editor maps`);
  }
  let gains = null;
  if (crs.WhiteBalance !== undefined && crs.WhiteBalance !== 'As Shot') {
    const kelvin = Number(crs.Temperature);
    const tint = Number(crs.Tint ?? '0');
    if (crs.WhiteBalance !== 'Custom' || !Number.isFinite(kelvin) || !Number.isFinite(tint)) throw new Error(`${entry.file}: white balance ${crs.WhiteBalance} without a temperature has no editor counterpart`);
    gains = whiteBalanceGains(kelvin, tint);
  }
  const lr = {};
  for (const k of NUMERIC) {
    if (crs[k] === undefined) continue;
    const v = Number(crs[k]);
    if (!Number.isFinite(v)) throw new Error(`${entry.file}: ${k}="${crs[k]}" is not a number`);
    lr[k] = v;
  }
  if ((lr.LuminanceSmoothing ?? 0) !== 0) throw new Error(`${entry.file}: LuminanceSmoothing has no editor control`);
  const at = (k) => lr[k] ?? LIGHTROOM_DEFAULTS[k] ?? 0;
  const mono = crs.Treatment === 'Monochrome' || crs.ConvertToGrayscale === 'True' || look?.name === 'Adobe Monochrome';
  if (look && !['Adobe Color', 'Adobe Vivid', 'Adobe Monochrome'].includes(look.name)) throw new Error(`${entry.file}: look ${look.name} is not one the editor has`);
  if (look && look.amount !== 1) throw new Error(`${entry.file}: a look amount of ${look.amount} has no editor control`);
  const profile = mono ? 'mono' : look?.name === 'Adobe Vivid' ? 'vivid' : 'color';
  const name = entry.name ?? crs.Name;
  const lowerBands = BANDS.map((b) => b.toLowerCase());
  const settings = {
    profile,
    light: {
      exposure: at('Exposure2012'),
      contrast: at('Contrast2012'),
      highlights: at('Highlights2012'),
      shadows: at('Shadows2012'),
      whites: at('Whites2012'),
      blacks: at('Blacks2012'),
    },
    color: { vibrance: at('Vibrance'), saturation: at('Saturation') },
    curve: Object.fromEntries(CURVES.map(([tag, key], i) => [key, i > 0 && gains ? scaleCurve(convertCurve(curves[tag]), gains[i - 1]) : convertCurve(curves[tag])])),
    mixer: Object.fromEntries(BANDS.map((b, i) => [lowerBands[i], { h: at(`HueAdjustment${b}`), s: at(`SaturationAdjustment${b}`), l: at(`LuminanceAdjustment${b}`) }])),
    bw: Object.fromEntries(BANDS.map((b, i) => [lowerBands[i], at(`GrayMixer${b}`)])),
    grading: {
      ...Object.fromEntries(WHEELS.map(([w, key]) => [key, { h: at(`ColorGrade${w}Hue`) === 0 && at(`ColorGrade${w}Sat`) === 0 ? 0 : wheelHueToOklch(at(`ColorGrade${w}Hue`)), c: at(`ColorGrade${w}Sat`), l: at(`ColorGrade${w}Lum`) }])),
      balance: at('ColorGradeBalance'),
      blending: at('ColorGradeBlending'),
    },
    effects: {
      clarity: at('Clarity2012'),
      texture: at('Texture'),
      dehaze: at('Dehaze'),
      vignette: at('PostCropVignetteAmount'),
      grain: at('GrainAmount'),
      grainSize: at('GrainSize'),
      grainRoughness: at('GrainRoughness'),
      grainColor: 0,
      halation: 0,
      halationRadius: 50,
      halationThreshold: 60,
      halationColor: 30,
      bloom: 0,
      bloomRadius: 50,
      bloomWarmth: 0,
      sharpen: at('Sharpness'),
    },
  };
  return {
    id: slugOf(name),
    order: entry.order,
    name,
    group: entry.group,
    note: entry.note,
    source: { ...SOURCE, file: entry.file, name: crs.Name },
    lightroom: {
      Treatment: crs.Treatment ?? 'Color',
      Look: look?.name ?? null,
      ...(gains ? { WhiteBalance: crs.WhiteBalance, Temperature: Number(crs.Temperature), Tint: Number(crs.Tint ?? '0') } : {}),
      ...lr,
      ...Object.fromEntries(CURVES.map(([tag]) => [tag, curves[tag] ?? [[0, 0], [255, 255]]])),
    },
    ...(ignored.length ? { ignored: ignored.sort() } : {}),
    settings,
  };
}

/** A channel curve with its outputs scaled by a gain (a white balance shift). */
function scaleCurve(points, gain) {
  return points.map(([x, y]) => [x, round(y * gain, 4)]);
}

// --- The overlay: film character the presets do not carry ----------------------------------------------------------

/**
 * The effects an overlay may set: the ones Lightroom presets have no setting for, and grain character (amount, size,
 * roughness), whose scales differ from Lightroom's, so a stock's grain is set to read as that stock.
 */
const OVERLAY_EFFECTS = new Set(['grain', 'grainColor', 'grainSize', 'grainRoughness', 'halation', 'halationRadius', 'halationThreshold', 'halationColor', 'bloom', 'bloomRadius', 'bloomWarmth', 'vignette']);

/**
 * A converted look with its overlay merged: the overlay's effects into the settings (only the ones in OVERLAY_EFFECTS,
 * within their sliders' ranges) and its notes into `notes`. Every look must have an overlay entry with notes.
 */
export function withOverlay(look, overlay) {
  const o = overlay[look.id];
  if (!o || typeof o.notes !== 'string' || o.notes.length === 0) throw new Error(`looks-overlay.json: ${look.id} needs notes`);
  const effects = { ...look.settings.effects };
  for (const [k, v] of Object.entries(o.effects ?? {})) {
    if (!OVERLAY_EFFECTS.has(k)) throw new Error(`looks-overlay.json: ${look.id} sets ${k}, which is the preset's to set`);
    const [lo, hi] = k === 'bloomWarmth' || k === 'vignette' ? [-100, 100] : [0, 100];
    if (typeof v !== 'number' || v < lo || v > hi) throw new Error(`looks-overlay.json: ${look.id}.${k} must be a number from ${lo} to ${hi}`);
    effects[k] = v;
  }
  const { settings, ...rest } = look;
  if (o.retired !== undefined && (typeof o.retired !== 'string' || o.retired === look.id)) throw new Error(`looks-overlay.json: ${look.id}.retired must name the look that replaces it`);
  return { ...rest, notes: o.notes, ...(o.effects ? { overlay: o.effects } : {}), ...(o.retired ? { retired: o.retired } : {}), settings: { ...settings, effects } };
}

/**
 * A creative preset adapted by its overlay's `adapt`: Lightroom settings replaced before the conversion (a cooler white
 * balance, less orange saturation …) and channel curves dropped (null), so an adaptation is written in the preset's own
 * terms and recorded in the look file as `adapted` (each setting's preset value and the value used). Film looks are
 * not adapted: they stay faithful.
 */
export function adaptPreset(parsed, entry, overlay) {
  const id = slugOf(entry.name ?? parsed.crs.Name);
  const adapt = overlay[id]?.adapt;
  if (!adapt) return { parsed, adapted: null };
  if (entry.group !== 'creative') throw new Error(`looks-overlay.json: ${id} is a film look; only creative looks are adapted`);
  const crs = { ...parsed.crs };
  const curves = { ...parsed.curves };
  const adapted = {};
  for (const [k, v] of Object.entries(adapt)) {
    // A channel curve set to null is dropped (the identity).
    if (CURVES.some(([tag]) => tag === k) && k !== 'ToneCurvePV2012' && v === null) {
      adapted[k] = [curves[k] ?? null, null];
      delete curves[k];
      continue;
    }
    if (!NUMERIC.includes(k) && k !== 'Temperature' && k !== 'Tint') throw new Error(`looks-overlay.json: ${id} adapts ${k}, which the converter does not map (a channel curve can only be dropped, with null)`);
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`looks-overlay.json: ${id}.adapt.${k} must be a number`);
    adapted[k] = [crs[k] === undefined ? null : Number(crs[k]), v];
    crs[k] = String(v);
  }
  return { parsed: { ...parsed, crs, curves }, adapted };
}

/**
 * Converts every chosen preset under `presetsRoot`, merges the overlay and writes the look files to `outDir` (retired
 * ones to `outDir/retired`, old files there replaced); returns the looks.
 */
export function importLooks(presetsRoot, outDir, overlayFile = OVERLAY_FILE) {
  const overlay = JSON.parse(readFileSync(overlayFile, 'utf8'));
  const looks = SELECTION.map((entry) => {
    const { parsed, adapted } = adaptPreset(parseXmp(readFileSync(path.join(presetsRoot, entry.file), 'utf8')), entry, overlay);
    const look = convertPreset(parsed, entry);
    return withOverlay(adapted ? { ...look, adapted } : look, overlay);
  });
  const unknown = Object.keys(overlay).filter((id) => !id.startsWith('$') && !looks.some((l) => l.id === id));
  if (unknown.length) throw new Error(`looks-overlay.json names looks that are not converted: ${unknown.join(', ')}`);
  for (const look of looks.filter((l) => l.retired)) {
    const by = looks.find((l) => l.id === look.retired);
    if (!by || by.retired) throw new Error(`looks-overlay.json: ${look.id} is retired for ${look.retired}, which is not an offered look`);
  }
  const retiredDir = path.join(outDir, 'retired');
  mkdirSync(retiredDir, { recursive: true });
  for (const dir of [outDir, retiredDir]) for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) rmSync(path.join(dir, f));
  for (const look of looks) writeFileSync(path.join(look.retired ? retiredDir : outDir, `${look.id}.json`), `${JSON.stringify(look, null, 2)}\n`);
  return looks;
}

/** The overlay file next to this script. */
const OVERLAY_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'looks-overlay.json');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const looks = importLooks(path.join(repo, 'third_party/emulsion-presets'), path.join(repo, 'shared/looks'));
  console.log(`looks-import: wrote ${looks.filter((l) => !l.retired).length} looks to shared/looks and ${looks.filter((l) => l.retired).length} to shared/looks/retired`);
}
