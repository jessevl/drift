/**
 * @file wheelMath.ts
 * @description The arithmetic of a colour wheel: a point on the wheel as a hue (OkLCh degrees, counter-clockwise from the right, as the grading stores it) and a strength (0 at the centre to 100 at the rim), and back; Shift's constraint (keep the hue the drag started with, change only the strength); the keyboard (left and right turn the hue, up and down change the strength, Shift by ten, Home resets); and the wheel's conic gradient.
 * Used by: ColorWheel.
 */
import { swatch } from './tracks';
import type { KeyMods } from './valueMath';

export interface HueStrength {
  h: number;
  c: number;
}

const DEG = 180 / Math.PI;
const wrap = (h: number) => ((Math.round(h) % 360) + 360) % 360;
const clampC = (c: number) => Math.round(Math.min(100, Math.max(0, c)));

/** The hue and strength at an offset (dx right, dy down) from the centre of a wheel of this radius. */
export function polarOf(dx: number, dy: number, radius: number): HueStrength {
  const r = Math.hypot(dx, dy);
  if (r < 1e-9) return { h: 0, c: 0 };
  return { h: wrap(Math.atan2(-dy, dx) * DEG), c: clampC((r / radius) * 100) };
}

/** The offset from the centre (dx right, dy down) where a hue and strength sit. */
export function pointOf({ h, c }: HueStrength, radius: number): { x: number; y: number } {
  const r = (Math.min(100, Math.max(0, c)) / 100) * radius;
  return { x: Math.cos(h / DEG) * r, y: -Math.sin(h / DEG) * r };
}

/** Shift held: the hue stays where the drag began and the strength follows the pointer along it. */
export function constrainToHue(dx: number, dy: number, radius: number, hue: number): HueStrength {
  const along = dx * Math.cos(hue / DEG) - dy * Math.sin(hue / DEG);
  return { h: wrap(hue), c: clampC((along / radius) * 100) };
}

/** The value a key gives, or null when the key is not the wheel's. */
export function wheelKey(key: string, mods: KeyMods, v: HueStrength): HueStrength | null {
  const by = mods.shiftKey ? 10 : 1;
  switch (key) {
    case 'ArrowRight':
      return { h: wrap(v.h + by), c: v.c };
    case 'ArrowLeft':
      return { h: wrap(v.h - by), c: v.c };
    case 'ArrowUp':
      return { h: v.h, c: clampC(v.c + by) };
    case 'ArrowDown':
      return { h: v.h, c: clampC(v.c - by) };
    case 'Home':
      return { h: 0, c: 0 };
    default:
      return null;
  }
}

/**
 * The wheel's colours as a CSS conic gradient. CSS turns clockwise from the top, the hue counter-clockwise from the
 * right, so the stop at conic angle a has hue 90 − a.
 */
export function wheelGradient(lightness = 0.7, chroma = 0.15): string {
  const stops = Array.from({ length: 25 }, (_, i) => {
    const a = i * 15;
    return `${swatch(lightness, chroma, (90 - a + 360) % 360)} ${a}deg`;
  });
  return `radial-gradient(closest-side, ${swatch(lightness, 0, 0)}, ${swatch(lightness, 0, 0, 0)}), conic-gradient(${stops.join(', ')})`;
}
