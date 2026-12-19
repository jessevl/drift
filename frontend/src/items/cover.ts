/**
 * @file cover.ts
 * @description The cover of a page or folder: a named wave palette or an image kept as an inline asset (`asset:<sha256>`). Reads whatever the server holds defensively.
 * Based on planneer@a73f6b2:frontend/src/components/common/CoverPickerModal.tsx (the colorful palettes and the cover values)
 *
 * Flat gradient covers from earlier versions still read: `parseCover` turns them into the nearest wave.
 * The server derives the asset reference from `cover` on every save, like it does for images in a document, so a member
 * who can open the item can read its cover.
 * Used by: the page view's cover band, the cover picker.
 */

/** `offsetY` is the image's vertical focal point in percent (0 top, 100 bottom); missing means centered. */
export type Cover = { kind: 'waves'; value: string } | { kind: 'image'; src: string; attribution?: string; offsetY?: number };

/** The two wave layers of a palette. Plain strings: design tokens (they follow dark mode) or fixed hex colors. */
export interface WavePalette {
  id: string;
  label: string;
  /** The back wave. */
  back: string;
  /** The front wave. */
  front: string;
}

/** The default look (and the first choice): the soft coral waves. */
export const DEFAULT_WAVES: WavePalette = { id: 'coral', label: 'Coral', back: 'var(--coral-soft)', front: 'var(--coral-line)' };

/** The wave variants to choose from: quiet token-based ones first, then colorful ones modelled on the ten gradients of the earlier app. */
export const COVER_WAVES: ReadonlyArray<WavePalette> = [
  DEFAULT_WAVES,
  { id: 'sand', label: 'Sand', back: 'var(--paper-3)', front: 'var(--line-2)' },
  { id: 'mist', label: 'Mist', back: 'var(--line)', front: 'var(--ink-3)' },
  { id: 'ink', label: 'Ink', back: 'var(--ink-3)', front: 'var(--ink-2)' },
  { id: 'ocean', label: 'Ocean', back: '#667eea', front: '#764ba2' },
  { id: 'forest', label: 'Forest', back: '#11998e', front: '#38ef7d' },
  { id: 'sunset', label: 'Sunset', back: '#f093fb', front: '#f5576c' },
  { id: 'fire', label: 'Fire', back: '#f12711', front: '#f5af19' },
  { id: 'teal', label: 'Teal', back: '#0093e9', front: '#80d0c7' },
  { id: 'rose', label: 'Rose', back: '#ee9ca7', front: '#ffdde1' },
  { id: 'midnight', label: 'Midnight', back: '#302b63', front: '#24243e' },
  { id: 'warm', label: 'Warm', back: '#fad961', front: '#f76b1c' },
  { id: 'cool', label: 'Cool', back: '#a1c4fd', front: '#c2e9fb' },
  { id: 'steel', label: 'Steel', back: '#2c3e50', front: '#4ca1af' },
];

/** Covers saved as flat gradients (earlier versions, the importer, imported `gradient-N` ids) render as the nearest wave. */
const LEGACY_GRADIENTS: Readonly<Record<string, string>> = {
  dawn: 'coral',
  coral: 'coral',
  sand: 'sand',
  mist: 'mist',
  dusk: 'mist',
  ink: 'ink',
  'gradient-1': 'ocean',
  'gradient-2': 'forest',
  'gradient-3': 'sunset',
  'gradient-4': 'fire',
  'gradient-5': 'teal',
  'gradient-6': 'rose',
  'gradient-7': 'midnight',
  'gradient-8': 'warm',
  'gradient-9': 'cool',
  'gradient-10': 'steel',
};

/** The palette of a wave id, or undefined for an unknown one. */
export function wavePalette(id: string): WavePalette | undefined {
  return COVER_WAVES.find((w) => w.id === id);
}

/** Keeps a focal offset inside 0..100 and rounds it to one decimal so saves stay small. */
export function clampOffset(value: number): number {
  return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
}

/** Reads an item's `cover` field: anything that is not a known cover shape is no cover. */
export function parseCover(raw: unknown): Cover | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const cover = raw as Record<string, unknown>;
  if (cover.kind === 'waves' && typeof cover.value === 'string' && wavePalette(cover.value)) return { kind: 'waves', value: cover.value };
  if (cover.kind === 'gradient' && typeof cover.value === 'string') {
    const wave = LEGACY_GRADIENTS[cover.value];
    return wave ? { kind: 'waves', value: wave } : null;
  }
  if (cover.kind === 'image' && typeof cover.src === 'string' && cover.src !== '') {
    const offsetY = typeof cover.offsetY === 'number' && Number.isFinite(cover.offsetY) ? clampOffset(cover.offsetY) : 50;
    return { kind: 'image', src: cover.src, ...(typeof cover.attribution === 'string' && cover.attribution ? { attribution: cover.attribution } : {}), ...(offsetY !== 50 ? { offsetY } : {}) };
  }
  return null;
}
