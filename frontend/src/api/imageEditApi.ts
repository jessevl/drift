/**
 * @file imageEditApi.ts
 * @description The photo editor's endpoints: what the editor opens (the edit's recipe and base version), the base version's pixels, saving a browser-rendered edit as a new version with its recipe, and reverting to the original.
 * Based on docs/api/image-edit.md
 *
 * Used by: the photo editor and the paste-edits queue.
 */
import { pb } from './client';

export interface ImageEditInfo {
  /** The current version, which a save or revert must still find (409 otherwise). */
  version: string;
  name: string;
  mime: string;
  /** The current version's edit, or null when it is an original. */
  edit: { v: number; recipe: unknown; base: string } | null;
  /** The version the recipe applies to; `browser` says whether the browser decodes its bytes or the server does. */
  base: { version: string; mime: string; size: number; browser: boolean };
}

const itemPath = (id: string) => `/api/items/${encodeURIComponent(id)}/image-edit`;

export function fetchImageEdit(id: string): Promise<ImageEditInfo> {
  return pb.send<ImageEditInfo>(itemPath(id), { method: 'GET' });
}

/** The pixels of a version: its own bytes for browser formats, the server's full-size JPEG decode for the rest. */
export async function fetchEditSource(id: string, version: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(pb.buildURL(`${itemPath(id)}/source?version=${encodeURIComponent(version)}`), { headers: { Authorization: pb.authStore.token }, signal });
  if (!response.ok) throw Object.assign(new Error(`The picture could not be loaded (${response.status})`), { status: response.status });
  return response.blob();
}

export interface SavedEdit {
  version: string;
  name: string;
}

/** Stores the rendered picture as a new version carrying the recipe. 409 when the file moved on since `version`. */
export function saveImageEdit(id: string, edit: { version: string; base: string; recipe: unknown; file: Blob }): Promise<SavedEdit> {
  const body = new FormData();
  body.append('version', edit.version);
  body.append('base', edit.base);
  body.append('recipe', JSON.stringify(edit.recipe));
  body.append('file', edit.file, 'edit');
  return pb.send<SavedEdit>(itemPath(id), { method: 'POST', body });
}

/** Adds a version that is the original again (and gives back the name a format change replaced). */
export function revertImageEdit(id: string, version: string): Promise<SavedEdit> {
  return pb.send<SavedEdit>(`${itemPath(id)}/revert`, { method: 'POST', body: { version } });
}

const EDITABLE = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/avif',
  'image/tiff',
  'image/bmp',
  ...['canon-cr2', 'canon-cr3', 'nikon-nef', 'sony-arw', 'adobe-dng', 'olympus-orf', 'panasonic-rw2', 'fuji-raf', 'pentax-pef', 'samsung-srw'].map((raw) => `image/x-${raw}`),
]);

/** Pictures the photo editor opens: what browsers decode, plus HEIC, AVIF, TIFF, BMP and camera raws, which the server decodes for it. */
export function isEditableImage(mime: string): boolean {
  return EDITABLE.has(mime);
}
