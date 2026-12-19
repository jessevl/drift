/**
 * @file exifRows.ts
 * @description The camera facts of a photo (`meta.exif`, written by the extract job) as labelled rows for the floating info panel: camera, lens, exposure (ISO, aperture, shutter) and focal length. Anything missing or of the wrong type is left out.
 * Used by: the Info panel's camera rows.
 */

export interface FactRow {
  label: string;
  value: string;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** Rows for `item.meta.exif`; an empty list for anything else. */
export function exifRows(meta: unknown): FactRow[] {
  const exif = typeof meta === 'object' && meta !== null ? (meta as { exif?: unknown }).exif : undefined;
  if (typeof exif !== 'object' || exif === null) return [];
  const facts = exif as Record<string, unknown>;
  const rows: FactRow[] = [];
  if (text(facts.camera)) rows.push({ label: 'Camera', value: text(facts.camera) });
  if (text(facts.lens)) rows.push({ label: 'Lens', value: text(facts.lens) });

  const iso = num(facts.iso);
  const aperture = num(facts.aperture);
  const shutter = text(facts.shutter);
  const exposure = [iso ? `ISO ${iso}` : '', aperture ? `ƒ/${aperture}` : '', shutter ? `${shutter} s` : ''].filter(Boolean);
  if (exposure.length > 0) rows.push({ label: 'Exposure', value: exposure.join(' · ') });

  const focal = num(facts.focalLength);
  if (focal) rows.push({ label: 'Focal length', value: `${focal} mm` });
  return rows;
}
