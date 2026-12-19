/**
 * @file color.ts
 * @description Colour math of the photo editor's working space (linear Rec.2020, D65): the sRGB transfer, the matrices between the pictures' spaces (sRGB, and Display P3, which shares sRGB's transfer curve) and Rec.2020, OkLab and OkLCh on Rec.2020 values, and the Bradford white balance from a temperature and tint slider.
 *
 * Every constant here is also written into the GLSL (glsl.ts reads them from this module), so the CPU reference and the
 * WebGL passes share one set of numbers.
 * Used by: the editor's passes (pixel.ts), the shader generator, the looks and their guardrail tests.
 */

export type Vec3 = [number, number, number];
/** A 3×3 matrix in row-major order. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export function mul3(m: Mat3, v: Vec3): Vec3 {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

export function matMul(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0) as Mat3;
  const at = (m: Mat3, i: number) => m[i] ?? 0;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = at(a, r * 3) * at(b, c) + at(a, r * 3 + 1) * at(b, 3 + c) + at(a, r * 3 + 2) * at(b, 6 + c);
  return out;
}

export function matInv(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** Linear Rec.709 (sRGB primaries) to linear Rec.2020, and back (ITU-R BT.2087). */
export const M709_TO_2020: Mat3 = [0.627404, 0.329283, 0.043313, 0.069097, 0.91954, 0.011362, 0.016391, 0.088013, 0.895595];
export const M2020_TO_709: Mat3 = matInv(M709_TO_2020);

/** Linear Rec.2020 to CIE XYZ (D65). */
export const M2020_TO_XYZ: Mat3 = [0.636958, 0.144617, 0.168881, 0.2627, 0.677998, 0.059302, 0, 0.028073, 1.060985];
export const MXYZ_TO_2020: Mat3 = matInv(M2020_TO_XYZ);

/** Linear Display P3 to CIE XYZ (D65); its second row is P3's luminance. */
const MP3_TO_XYZ: Mat3 = [0.4865709, 0.2656677, 0.1982173, 0.2289746, 0.6917385, 0.0792869, 0, 0.0451134, 1.0439444];

/** The spaces a photo is edited and saved in: sRGB, or Display P3 when the original is (its wider gamut is kept). */
export type PictureSpace = 'srgb' | 'display-p3';

export interface SpaceMatrices {
  /** Linear picture space to the working space (linear Rec.2020). */
  toWork: Mat3;
  fromWork: Mat3;
  /** Relative luminance weights of the picture space, for gamut mapping at the output. */
  luma: Vec3;
}

const P3_TO_2020: Mat3 = matMul(MXYZ_TO_2020, MP3_TO_XYZ);

export const SPACES: Readonly<Record<PictureSpace, SpaceMatrices>> = {
  srgb: { toWork: M709_TO_2020, fromWork: M2020_TO_709, luma: [0.2126, 0.7152, 0.0722] },
  'display-p3': { toWork: P3_TO_2020, fromWork: matInv(P3_TO_2020), luma: [MP3_TO_XYZ[3], MP3_TO_XYZ[4], MP3_TO_XYZ[5]] },
};

/** Relative luminance weights of Rec.2020. */
export const LUMA: Vec3 = [0.2627, 0.678, 0.0593];

export const luma = (c: Vec3): number => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];

export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

// OkLab (Björn Ottosson, public domain), with its first matrix moved from linear sRGB onto linear Rec.2020.
const OK_M1_709: Mat3 = [0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451, 0.1073969566, 0.0883024619, 0.2817188376, 0.6299787005];
const OK_M2: Mat3 = [0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371, 0.7827717662, -0.808675766];
export const OK_M1: Mat3 = matMul(OK_M1_709, M2020_TO_709);
export const OK_M1_INV: Mat3 = matInv(OK_M1);
export const OK_M2_INV: Mat3 = matInv(OK_M2);
export { OK_M2 };

const cbrt = (x: number): number => (x < 0 ? -Math.pow(-x, 1 / 3) : Math.pow(x, 1 / 3));

/** Linear Rec.2020 to OkLab (L about 0 to 1, a and b about ±0.4). */
export function toOklab(c: Vec3): Vec3 {
  const lms = mul3(OK_M1, c);
  return mul3(OK_M2, [cbrt(lms[0]), cbrt(lms[1]), cbrt(lms[2])]);
}

export function fromOklab(lab: Vec3): Vec3 {
  const l = mul3(OK_M2_INV, lab);
  return mul3(OK_M1_INV, [l[0] * l[0] * l[0], l[1] * l[1] * l[1], l[2] * l[2] * l[2]]);
}

/** OkLCh: lightness, chroma and hue in degrees (0 to 360). */
export function toOklch(c: Vec3): Vec3 {
  const [L, a, b] = toOklab(c);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return [L, Math.hypot(a, b), h < 0 ? h + 360 : h];
}

// --- White balance -------------------------------------------------------------------------------------------------

const BRADFORD: Mat3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
const BRADFORD_INV: Mat3 = matInv(BRADFORD);
const D65_XY: [number, number] = [0.31271, 0.32902];

/** A point of the Planckian locus (Kim et al. 2002) as CIE xy, for 1667 K to 25000 K. */
export function planckXY(kelvin: number): [number, number] {
  const T = Math.min(25000, Math.max(1667, kelvin));
  const t1 = 1e3 / T;
  const t2 = 1e6 / (T * T);
  const t3 = 1e9 / (T * T * T);
  const x = T <= 4000 ? -0.2661239 * t3 - 0.234358 * t2 + 0.8776956 * t1 + 0.17991 : -3.0258469 * t3 + 2.1070379 * t2 + 0.2226347 * t1 + 0.24039;
  let y: number;
  if (T <= 2222) y = -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683;
  else if (T <= 4000) y = -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867;
  else y = 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  return [x, y];
}

const xyToUv = ([x, y]: [number, number]): [number, number] => {
  const d = -2 * x + 12 * y + 3;
  return [(4 * x) / d, (6 * y) / d];
};
const uvToXy = ([u, v]: [number, number]): [number, number] => {
  const d = 2 * u - 8 * v + 4;
  return [(3 * u) / d, (2 * v) / d];
};
const xyToXYZ = ([x, y]: [number, number]): Vec3 => [x / y, 1, (1 - x - y) / y];

/** One step of the temperature slider in mired. ±100 moves the assumed light between about 4300 K and 13500 K. */
const MIRED_PER_STEP = 0.8;
/** One step of the tint slider as a distance from the Planckian locus (Duv). */
const DUV_PER_STEP = 0.0002;

/**
 * The white the photo is assumed to have been lit by, for a temperature and tint slider (−100 to 100). Zero for both is
 * D65 exactly, so an untouched slider is the identity. A positive temperature assumes a bluer light, which the
 * adaptation then warms; a positive tint assumes a greener one, which it turns magenta.
 */
export function sliderWhite(temp: number, tint: number): [number, number] {
  const base = 1e6 / 6504;
  const at = (mired: number) => xyToUv(planckXY(1e6 / mired));
  const ref = at(base);
  const moved = at(base - temp * MIRED_PER_STEP);
  // The locus's normal at the reference, pointing to the green side (towards larger v).
  const near = at(base + 1);
  const tx = near[0] - ref[0];
  const ty = near[1] - ref[1];
  const len = Math.hypot(tx, ty);
  let nx = -ty / len;
  let ny = tx / len;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const d65 = xyToUv(D65_XY);
  const duv = tint * DUV_PER_STEP;
  return uvToXy([d65[0] + moved[0] - ref[0] + nx * duv, d65[1] + moved[1] - ref[1] + ny * duv]);
}

/** The Bradford adaptation from a white to D65, as a matrix on linear Rec.2020. */
export function whiteBalanceMatrix(temp: number, tint: number): Mat3 {
  if (temp === 0 && tint === 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const src = mul3(BRADFORD, xyToXYZ(sliderWhite(temp, tint)));
  const dst = mul3(BRADFORD, xyToXYZ(D65_XY));
  const scale: Mat3 = [dst[0] / src[0], 0, 0, 0, dst[1] / src[1], 0, 0, 0, dst[2] / src[2]];
  const cat = matMul(BRADFORD_INV, matMul(scale, BRADFORD));
  return matMul(MXYZ_TO_2020, matMul(cat, M2020_TO_XYZ));
}
