/**
 * @file fontFaces.ts
 * @description What the font menus need to draw each font in its own face: the bundled face that stands in for a family (Carlito for Calibri), loaded into the page under a name of its own when a menu first shows it, the CSS stack to draw it with, and the group it is listed under (sans serif, serif, monospace, other).
 * The faces come from `@betteroffice/fonts`, the same files the editors render with, served from Drift's own origin.
 * Used by: FontPanel.
 */
import { registerBundledFontFace, resolveBundledFamilyFace } from '@betteroffice/fonts';

export type FontGroup = 'document' | 'sans-serif' | 'serif' | 'monospace' | 'other';

export const GROUP_LABELS: Record<FontGroup, string> = {
  document: 'In this document',
  'sans-serif': 'Sans serif',
  serif: 'Serif',
  monospace: 'Monospace',
  other: 'Other',
};

/** The families people know by name, by group; anything else is listed under Other. */
const KNOWN: Record<string, Exclude<FontGroup, 'document'>> = {
  arial: 'sans-serif', calibri: 'sans-serif', 'calibri light': 'sans-serif', helvetica: 'sans-serif', verdana: 'sans-serif', tahoma: 'sans-serif', 'segoe ui': 'sans-serif',
  inter: 'sans-serif', roboto: 'sans-serif', 'open sans': 'sans-serif', 'dm sans': 'sans-serif', montserrat: 'sans-serif', poppins: 'sans-serif', oswald: 'sans-serif',
  heebo: 'sans-serif', carlito: 'sans-serif', 'liberation sans': 'sans-serif', 'source sans pro': 'sans-serif', 'source sans 3': 'sans-serif', selawik: 'sans-serif', aptos: 'sans-serif',
  'noto sans': 'sans-serif', lato: 'sans-serif', 'trebuchet ms': 'sans-serif', 'century gothic': 'sans-serif', 'gill sans mt': 'sans-serif',
  cambria: 'serif', 'times new roman': 'serif', georgia: 'serif', garamond: 'serif', 'palatino linotype': 'serif', 'book antiqua': 'serif', gelasio: 'serif', caladea: 'serif',
  'liberation serif': 'serif', 'dm serif display': 'serif', 'eb garamond': 'serif', constantia: 'serif',
  'courier new': 'monospace', consolas: 'monospace', 'liberation mono': 'monospace', 'lucida console': 'monospace', courier: 'monospace',
};

const FALLBACK: Record<Exclude<FontGroup, 'document'>, string> = { 'sans-serif': 'sans-serif', serif: 'serif', monospace: 'monospace', other: 'sans-serif' };

export function groupOf(family: string, hint?: string): Exclude<FontGroup, 'document'> {
  if (hint === 'sans-serif' || hint === 'serif' || hint === 'monospace') return hint;
  return KNOWN[family.toLowerCase()] ?? (hint === 'cursive' ? 'other' : 'other');
}

/** The bundled face drawn for a family, when Drift has one (Calibri is drawn with Carlito). */
export function faceName(family: string): string | null {
  return resolveBundledFamilyFace(family, false, false)?.family ?? null;
}

const loaded = new Map<string, Promise<void>>();

/** The page-local CSS name a bundled face is loaded under, so it never shadows a font the person has installed. */
const cssName = (face: string) => `drift-preview-${face.replace(/[^a-z0-9]+/gi, '-')}`;

/** Starts loading the face of each family (once per page); the menu redraws in the face when it arrives. */
export function loadFaces(families: readonly string[]): void {
  for (const family of families) {
    const face = resolveBundledFamilyFace(family, false, false);
    if (!face || loaded.has(face.family)) continue;
    loaded.set(face.family, registerBundledFontFace(face, cssName(face.family)).catch(() => undefined));
  }
}

/** The CSS font stack that draws `family` in the menu: its bundled face first, then the family itself, then the group's generic face. */
export function previewStack(family: string, group: Exclude<FontGroup, 'document'>, css?: string): string {
  const face = faceName(family);
  const own = css ?? `"${family}"`;
  return face ? `"${cssName(face)}", ${own}, ${FALLBACK[group]}` : `${own}, ${FALLBACK[group]}`;
}
