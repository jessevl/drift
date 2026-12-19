/**
 * @file paletteData.ts
 * @description The colours of the editors' colour picker, as document colours (what a person writes into a file, not Drift's own chrome): the ten theme colours of an Office document with their lighter and darker steps, the ten standard colours, and the colours picked lately (kept on this device, newest first).
 * Used by: palette.tsx, docxTableStyles.ts.
 */

/** The theme colours of an Office document (text, background, the two greys, then the six accents). */
export const THEME = ['#1C1B1A', '#FFFFFF', '#F1EFEB', '#44546A', '#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47'] as const;

/** Lighter steps (toward white) and darker steps (toward black), as Office draws them under each theme colour. */
const STEPS = [0.8, 0.6, 0.4, -0.25, -0.5] as const;

export const STANDARD = ['#C00000', '#FF0000', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#002060', '#7030A0'] as const;

/** A colour moved toward white (`step` > 0) or black (`step` < 0) by `step`. */
export function tint(hex: string, step: number): string {
  const n = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const v = (n >> shift) & 0xff;
    return Math.round(step >= 0 ? v + (255 - v) * step : v * (1 + step));
  };
  return `#${[16, 8, 0].map((shift) => channel(shift).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** The theme rows: the colours themselves, then each step (white has no lighter steps: it repeats). */
export const THEME_ROWS: readonly (readonly string[])[] = [THEME, ...STEPS.map((step) => THEME.map((hex) => (hex === '#FFFFFF' && step > 0 ? hex : tint(hex, step))))];

/** Names of the theme colours, for the swatches' labels. */
const THEME_NAMES = ['Text', 'Background', 'Light grey', 'Dark blue grey', 'Blue', 'Orange', 'Grey', 'Gold', 'Light blue', 'Green'];
const STEP_NAMES = ['lighter 80%', 'lighter 60%', 'lighter 40%', 'darker 25%', 'darker 50%'];
const STANDARD_NAMES = ['Dark red', 'Red', 'Orange', 'Yellow', 'Light green', 'Green', 'Light blue', 'Blue', 'Dark blue', 'Purple'];

/** The spoken name of a swatch: "Blue, lighter 40%". */
export function swatchName(row: number, col: number): string {
  const base = THEME_NAMES[col] ?? 'Colour';
  return row === 0 ? base : `${base}, ${STEP_NAMES[row - 1] ?? ''}`;
}
export const standardName = (index: number) => STANDARD_NAMES[index] ?? 'Colour';

const RECENT_KEY = 'drift-office-recent-colours';
const RECENT_MAX = 8;

/** The colours picked lately, newest first. */
export function recentColours(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && /^#[0-9A-F]{6}$/i.test(v)).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberColour(hex: string): void {
  const next = [hex.toUpperCase(), ...recentColours().filter((c) => c.toUpperCase() !== hex.toUpperCase())].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // A full or blocked storage only loses the list of recent colours.
  }
}

/** `#RRGGBB` from what a person typed (with or without the #, three or six digits), or null. */
export function parseHex(text: string): string | null {
  const t = text.trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(t)) return `#${t.toUpperCase()}`;
  if (/^[0-9a-f]{3}$/i.test(t)) return `#${t.split('').map((c) => c + c).join('').toUpperCase()}`;
  return null;
}
