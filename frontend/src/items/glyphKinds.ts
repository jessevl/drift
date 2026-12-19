/**
 * @file glyphKinds.ts
 * @description Which glyph an item gets: the registry types for folders and native items, and for plain files a family chosen from the MIME type and the extension. This is the one central lookup for file-type icons (PDF, document, sheet, slides, text, image, audio, video, archive, code, e-book, disk image, executable, shortcut, other); about 140 extensions map to a family.
 * Based on planneer@a73f6b2:frontend/src/components/common/ItemIcon.tsx
 *
 * Pure, so the mapping can be tested without rendering. The colors of the families are in styles/glyphs.css.
 * Used by: the type registry (icons), ItemGlyph.
 */
import type { ItemType } from '@/generated/itemTypes';

/** The families a plain file can belong to. */
export type FileFamily = 'pdf' | 'image' | 'video' | 'audio' | 'document' | 'sheet' | 'slides' | 'text' | 'archive' | 'code' | 'ebook' | 'disk' | 'executable' | 'shortcut' | 'other';

/** Everything that has a glyph: an item type, or a family of plain files. */
export type GlyphKind = Exclude<ItemType, 'file'> | FileFamily;

const BY_EXTENSION: Record<string, FileFamily> = {
  pdf: 'pdf',
  jpg: 'image', jpeg: 'image', jfif: 'image', png: 'image', gif: 'image', webp: 'image', avif: 'image', heic: 'image', heif: 'image', svg: 'image', bmp: 'image', tif: 'image', tiff: 'image', ico: 'image',
  psd: 'image', ai: 'image', sketch: 'image', fig: 'image', xd: 'image', raw: 'image', dng: 'image', cr2: 'image', nef: 'image',
  mp4: 'video', mov: 'video', mkv: 'video', webm: 'video', avi: 'video', m4v: 'video', wmv: 'video', flv: 'video', mpg: 'video', mpeg: 'video', '3gp': 'video',
  mp3: 'audio', wav: 'audio', flac: 'audio', m4a: 'audio', ogg: 'audio', aac: 'audio', opus: 'audio', wma: 'audio', aiff: 'audio', mid: 'audio', midi: 'audio',
  doc: 'document', docx: 'document', docm: 'document', dot: 'document', dotx: 'document', odt: 'document', pages: 'document',
  xls: 'sheet', xlsx: 'sheet', xlsm: 'sheet', ods: 'sheet', csv: 'sheet', tsv: 'sheet', numbers: 'sheet',
  ppt: 'slides', pptx: 'slides', pptm: 'slides', odp: 'slides', key: 'slides',
  txt: 'text', md: 'text', markdown: 'text', rtf: 'text', log: 'text', tex: 'text', srt: 'text', vtt: 'text', ics: 'text', vcf: 'text', eml: 'text',
  zip: 'archive', tar: 'archive', gz: 'archive', tgz: 'archive', rar: 'archive', '7z': 'archive', bz2: 'archive', xz: 'archive', zst: 'archive',
  js: 'code', jsx: 'code', mjs: 'code', cjs: 'code', ts: 'code', tsx: 'code', py: 'code', go: 'code', rs: 'code', rb: 'code', java: 'code', kt: 'code', swift: 'code', c: 'code', h: 'code', cpp: 'code', cs: 'code', php: 'code', sh: 'code', sql: 'code',
  lua: 'code', dart: 'code', scala: 'code', r: 'code', vue: 'code', svelte: 'code', bat: 'code', ps1: 'code', ini: 'code', env: 'code', conf: 'code',
  json: 'code', yaml: 'code', yml: 'code', toml: 'code', xml: 'code', html: 'code', htm: 'code', css: 'code', scss: 'code',
  epub: 'ebook', mobi: 'ebook', azw3: 'ebook',
  iso: 'disk', dmg: 'disk', img: 'disk',
  exe: 'executable', msi: 'executable', apk: 'executable', app: 'executable', deb: 'executable', jar: 'executable',
  url: 'shortcut', webloc: 'shortcut', lnk: 'shortcut',
};

const CAD = new Set(['dwg', 'dxf', 'dwf']);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** The family of a plain file. The MIME type wins over the extension when it is specific. */
export function fileFamilyOf(file: { name: string; mime: string }): FileFamily {
  const mime = file.mime.toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  // CAD drawings carry an image/vnd.* type but are no pictures: a picture glyph on a .dwg misleads.
  if (CAD.has(extensionOf(file.name))) return 'other';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/zip' || mime.includes('x-tar') || mime.includes('x-7z') || mime.includes('gzip') || mime.includes('x-rar')) return 'archive';
  if (mime.includes('spreadsheet') || mime === 'text/csv' || mime === 'application/vnd.ms-excel') return 'sheet';
  if (mime.includes('presentation') || mime === 'application/vnd.ms-powerpoint') return 'slides';
  if (mime.includes('wordprocessing') || mime === 'application/msword') return 'document';
  if (mime === 'text/plain' || mime === 'text/markdown' || mime === 'application/rtf' || mime === 'text/rtf') return 'text';
  if (mime === 'application/epub+zip') return 'ebook';
  return BY_EXTENSION[extensionOf(file.name)] ?? 'other';
}

/** The glyph kind of an item. */
export function glyphKindOf(item: { type: ItemType; name: string; mime: string }): GlyphKind {
  return item.type === 'file' ? fileFamilyOf(item) : item.type;
}

const KIND_LABELS: Record<GlyphKind, string> = {
  folder: 'Folder',
  page: 'Page',
  tasks: 'Task list',
  whiteboard: 'Whiteboard',
  base: 'Base',
  smart: 'Smart folder',
  album: 'Album',
  pdf: 'PDF',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  document: 'Document',
  sheet: 'Spreadsheet',
  slides: 'Presentation',
  text: 'Text',
  archive: 'Archive',
  code: 'Code',
  ebook: 'E-book',
  disk: 'Disk image',
  executable: 'Application',
  shortcut: 'Shortcut',
  other: 'File',
};

/** The name of a kind as a listing shows it (the Type column, the Type filter). */
export function kindLabel(kind: GlyphKind): string {
  return KIND_LABELS[kind];
}

export { isLucideName } from '@frameer/lib/lucideCatalogue';
