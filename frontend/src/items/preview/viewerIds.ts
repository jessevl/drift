/**
 * @file viewerIds.ts
 * @description Which viewer shows a file: the viewer ids, the extension and MIME tables, and the image formats some browsers cannot decode. Pure functions with no viewer code, so the public share page can ask the question without loading the registry's viewers.
 * Used by: the preview registry, the image viewer and the public share page.
 */

export type ViewerId = 'image' | 'pdf' | 'media' | 'audio' | 'text' | 'markdown' | 'sheet' | 'docx' | 'odt' | 'slides' | 'archive' | 'comic' | 'model3d' | 'epub';

/** Camera raw formats: the server pulls out the JPEG preview each one embeds, and the image viewer shows that. */
export const RAW_EXTENSIONS: readonly string[] = ['cr2', 'cr3', 'nef', 'arw', 'dng', 'orf', 'rw2', 'raf', 'pef', 'srw'];

/** Extensions that name a viewer whatever the MIME type says (browsers and uploads often send `application/octet-stream`). */
const BY_EXTENSION: Readonly<Record<string, ViewerId>> = {
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', avif: 'image', heic: 'image', heif: 'image', svg: 'image', bmp: 'image', tif: 'image', tiff: 'image',
  cr2: 'image', cr3: 'image', nef: 'image', arw: 'image', dng: 'image', orf: 'image', rw2: 'image', raf: 'image', pef: 'image', srw: 'image',
  pdf: 'pdf',
  mp4: 'media', m4v: 'media', webm: 'media', mov: 'media', ogv: 'media', mkv: 'media',
  mp3: 'audio', wav: 'audio', ogg: 'audio', oga: 'audio', m4a: 'audio', flac: 'audio', opus: 'audio', aac: 'audio',
  md: 'markdown', markdown: 'markdown',
  csv: 'sheet', tsv: 'sheet', xlsx: 'sheet', xls: 'sheet', ods: 'sheet',
  docx: 'docx', odt: 'odt', pptx: 'slides', odp: 'slides',
  stl: 'model3d', '3mf': 'model3d',
  epub: 'epub',
  zip: 'archive',
  cbz: 'comic',
  txt: 'text', log: 'text', json: 'text', jsonl: 'text', ndjson: 'text', js: 'text', mjs: 'text', cjs: 'text', ts: 'text', tsx: 'text', jsx: 'text', css: 'text', scss: 'text',
  html: 'text', htm: 'text', xml: 'text', py: 'text', rb: 'text', go: 'text', rs: 'text', java: 'text', c: 'text', h: 'text', cpp: 'text', hpp: 'text', cs: 'text', php: 'text',
  sh: 'text', bash: 'text', zsh: 'text', yml: 'text', yaml: 'text', toml: 'text', ini: 'text', conf: 'text', cfg: 'text', env: 'text', sql: 'text', lua: 'text', swift: 'text', kt: 'text',
  diff: 'text', patch: 'text', tex: 'text', srt: 'text', vtt: 'text',
  cc: 'text', cxx: 'text', hh: 'text', hxx: 'text', kts: 'text', scala: 'text', dockerfile: 'text', sass: 'text',
};

/** The viewer of a MIME type, or null. */
function byMime(mime: string): ViewerId | null {
  const type = mime.toLowerCase().split(';')[0]?.trim() ?? '';
  if (type === 'application/pdf') return 'pdf';
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'media';
  if (type.startsWith('audio/')) return 'audio';
  if (type === 'model/stl' || type === 'application/sla' || type === 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml') return 'model3d';
  if (type === 'application/epub+zip') return 'epub';
  if (type === 'application/vnd.oasis.opendocument.text') return 'odt';
  if (type === 'application/vnd.oasis.opendocument.presentation' || type.includes('presentationml.presentation')) return 'slides';
  if (type === 'application/vnd.oasis.opendocument.spreadsheet') return 'sheet';
  if (type === 'text/markdown') return 'markdown';
  if (type === 'text/csv' || type === 'text/tab-separated-values' || type === 'application/vnd.ms-excel' || type.includes('spreadsheetml')) return 'sheet';
  if (type.includes('wordprocessingml.document')) return 'docx';
  if (type === 'application/zip' || type === 'application/x-zip-compressed') return 'archive';
  if (type === 'application/vnd.comicbook+zip' || type === 'application/x-cbz') return 'comic';
  if (type.startsWith('text/') || ['application/json', 'application/xml', 'application/javascript', 'application/yaml', 'application/x-sh'].includes(type)) return 'text';
  return null;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** The id of the viewer for a file, or null when none shows it (the generic card with Download is used). */
export function viewerIdFor(file: { name: string; mime: string }): ViewerId | null {
  const known = BY_EXTENSION[extensionOf(file.name)] ?? byMime(file.mime);
  if (known) return known;
  // Source files that have no extension at all.
  return ['dockerfile', 'makefile'].includes(file.name.toLowerCase()) ? 'text' : null;
}

/** Image formats some browsers cannot decode: they are shown through the server's decoded variant when there is one. */
export function needsDecodedVariant(file: { name: string; mime: string }): boolean {
  const mime = file.mime.toLowerCase();
  const ext = extensionOf(file.name);
  return mime === 'image/heic' || mime === 'image/heif' || mime === 'image/tiff' || ['heic', 'heif', 'tif', 'tiff'].includes(ext) || RAW_EXTENSIONS.includes(ext);
}

/** Whether the file is a camera raw: shown through the JPEG preview the server takes out of it. */
export function isRawPhoto(file: { name: string }): boolean {
  return RAW_EXTENSIONS.includes(extensionOf(file.name));
}

/** Whether the file is HEIC or HEIF, which the server converts for preview. */
export function isHeif(file: { name: string; mime: string }): boolean {
  const mime = file.mime.toLowerCase();
  return mime === 'image/heic' || mime === 'image/heif' || ['heic', 'heif'].includes(extensionOf(file.name));
}

/** What the viewers that ask the server about an item by id preview. A linked file is no item to the server, so these cannot show one. */
const NEEDS_ITEM: Readonly<Partial<Record<ViewerId, string>>> = { archive: 'archives', comic: 'comic books', slides: 'presentations', odt: 'documents of this kind' };

/** The noun for a viewer that cannot read linked files ("archives"), or null when the viewer works for them. */
export function linkedUnavailableNoun(viewer: ViewerId | null): string | null {
  return (viewer && NEEDS_ITEM[viewer]) || null;
}
