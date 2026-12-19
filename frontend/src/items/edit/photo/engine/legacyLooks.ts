/**
 * @file legacyLooks.ts
 * @description The nine film looks of older recipes (Portrait 160 … Mono 3200; shared/looks/legacy/*.json, generated into src/generated/looks.ts). The picker does not offer them, but recipes saved with one still name it and must render as they did, so they keep their own profile, applied after white balance and exposure and before the tone sliders: a characteristic curve, per-hue OkLCh adjustments in eight bands (the skin band protected in pixel.ts), a soft chroma compression, a warm paper white, gentle split toning, a grain profile and, for Tungsten 800 only, halation. The reader caps every value at what their guardrails allowed.
 * Used by: params.ts, the looks picker (the name of an old recipe's look), the guardrail tests.
 */
import { LEGACY_LOOK_FILES } from '@/generated/looks';
import type { LookGroup } from './looks';

export interface LookBand {
  /** Hue shift in degrees. */
  h: number;
  /** Chroma change as a fraction (−0.3 to 0.3). */
  c: number;
  /** Lightness change in OkLab L (−0.05 to 0.05). */
  l: number;
}

export interface LegacyLook {
  id: string;
  name: string;
  group: LookGroup;
  note: string;
  curve: {
    /** Slope in log exposure around middle grey. */
    contrast: number;
    /** Where the toe begins (stops below middle grey) and how far it rolls off (stops). */
    toeStart: number;
    toeRange: number;
    /** Where the shoulder begins (stops above middle grey) and the level the picture's white lands on (0.9 to 1), so a look rolls highlights off instead of clipping them. */
    shoulderStart: number;
    white: number;
    /** Black lift as a fraction of white, at most 0.03. */
    blackLift: number;
  };
  bands: LookBand[];
  chroma: { scale: number; knee: number; range: number };
  /** Paper white warmth as OkLab a and b offsets at white, in hundredths. */
  warmth: { a: number; b: number };
  /** Split toning; c is OkLab chroma in hundredths, at most 4. */
  split: { shadows: { h: number; c: number }; highlights: { h: number; c: number } };
  /** Channel weights of a black-and-white look (linear Rec.2020), or null for colour. */
  mono: [number, number, number] | null;
  /** amount 0 to 1; size is the number of grain cells across the long edge. */
  grain: { amount: number; size: number };
  halation: { amount: number; threshold: number; tint: [number, number, number] } | null;
}

const clamp = (v: unknown, lo: number, hi: number, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const vec3 = (v: unknown, lo: number, hi: number, fallback: [number, number, number]): [number, number, number] =>
  Array.isArray(v) && v.length === 3 ? [clamp(v[0], lo, hi, fallback[0]), clamp(v[1], lo, hi, fallback[1]), clamp(v[2], lo, hi, fallback[2])] : fallback;

/** A look from its JSON, every value held inside the guardrails' range. */
export function readLegacyLook(input: unknown): LegacyLook | null {
  const o = obj(input);
  if (typeof o.id !== 'string' || typeof o.name !== 'string') return null;
  const group: LookGroup = o.group === 'slide' || o.group === 'mono' ? o.group : 'negative';
  const curve = obj(o.curve);
  const bandsIn = Array.isArray(o.bands) ? o.bands : [];
  const bands = Array.from({ length: 8 }, (_, i) => {
    const b = obj(bandsIn[i]);
    return { h: clamp(b.h, -10, 10, 0), c: clamp(b.c, -0.3, 0.3, 0), l: clamp(b.l, -0.05, 0.05, 0) };
  });
  const chroma = obj(o.chroma);
  const warmth = obj(o.warmth);
  const split = obj(o.split);
  const tone = (v: unknown) => {
    const t = obj(v);
    return { h: clamp(t.h, 0, 360, 0), c: clamp(t.c, 0, 4, 0) };
  };
  const grain = obj(o.grain);
  const hal = o.halation === null || o.halation === undefined ? null : obj(o.halation);
  return {
    id: o.id,
    name: o.name,
    group,
    note: typeof o.note === 'string' ? o.note : '',
    curve: {
      contrast: clamp(curve.contrast, 0.7, 1.4, 1),
      toeStart: clamp(curve.toeStart, 1, 8, 4),
      toeRange: clamp(curve.toeRange, 0.5, 10, 4),
      shoulderStart: clamp(curve.shoulderStart, 0.5, 2.4, 1.5),
      white: clamp(curve.white, 0.9, 1, 0.98),
      blackLift: clamp(curve.blackLift, 0, 0.03, 0),
    },
    bands,
    chroma: { scale: clamp(chroma.scale, 0.7, 1.15, 1), knee: clamp(chroma.knee, 0.05, 0.4, 0.2), range: clamp(chroma.range, 0.02, 0.4, 0.1) },
    warmth: { a: clamp(warmth.a, -1, 1, 0), b: clamp(warmth.b, -1, 2, 0) },
    split: { shadows: tone(split.shadows), highlights: tone(split.highlights) },
    mono: group === 'mono' ? vec3(o.mono, 0, 1, [0.25, 0.65, 0.1]) : null,
    grain: { amount: clamp(grain.amount, 0, 0.3, 0), size: clamp(grain.size, 400, 4000, 1600) },
    halation: hal ? { amount: clamp(hal.amount, 0, 0.5, 0), threshold: clamp(hal.threshold, 0.5, 4, 1), tint: vec3(hal.tint, 0, 1, [1, 0.3, 0.1]) } : null,
  };
}

export const LEGACY_LOOKS: LegacyLook[] = LEGACY_LOOK_FILES.map(readLegacyLook).filter((l): l is LegacyLook => l !== null);

export function legacyLookById(id: string | null | undefined): LegacyLook | null {
  return LEGACY_LOOKS.find((l) => l.id === id) ?? null;
}
