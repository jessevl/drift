/**
 * @file previewApi.ts
 * @description Typed calls for the file viewers: the current content of a file (hash, type, size), the entry listing of a zip, the outline of a presentation or text document, and the URLs of a comic page and of one entry inside a zip.
 * Based on docs/api/previews.md
 *
 * Used by: the preview hooks and the archive, comic, slides and text-document viewers.
 */
import { pb } from './client';

/** What a viewer needs to fetch a file's bytes: `/api/blobs/<sha>` with a token. */
export interface FileContent {
  sha: string;
  mime: string;
  size: number;
  name: string;
  /** The id of the version the content belongs to. */
  version: string;
  /** The image variants the server has made so far (size to hash); empty until the thumbnail job ran. */
  thumbs: Record<string, string>;
}

export interface ArchiveEntry {
  path: string;
  size: number;
  dir: boolean;
}

export interface ArchiveListing {
  entries: ArchiveEntry[];
  /** Entries in the archive; `entries` holds the first 10,000. */
  total: number;
  /** Image entries, in reading order. */
  pages: number;
  /** Some entry is password protected, so its content cannot be shown. */
  encrypted: boolean;
}

export interface SlideOutline {
  title: string;
  text: string[];
  notes: string;
  /** Entry paths of the pictures on the slide (fetch with `entryUrl`). */
  images: string[];
}

/** The outline of a pptx, odp (slides) or odt (a safe HTML subset) file. */
export interface Outline {
  kind: 'slides' | 'document';
  slides?: SlideOutline[];
  /** Slides in the file; `slides` holds at most 300. */
  total?: number;
  html?: string;
  truncated: boolean;
}

export function fetchFileContent(id: string): Promise<FileContent> {
  return pb.send<FileContent>(`/api/items/${encodeURIComponent(id)}/source`, { method: 'GET' });
}

/** Lists a zip file's entries; the server reads only its central directory. */
export function fetchArchive(id: string): Promise<ArchiveListing> {
  return pb.send<ArchiveListing>(`/api/items/${encodeURIComponent(id)}/archive`, { method: 'GET' });
}

/** The image of page `page` (1-based) of a comic archive. `token` is a blob token for the file's hash. */
export function comicPageUrl(id: string, page: number, token: string): string {
  return `/api/items/${encodeURIComponent(id)}/pages/${page}.webp?t=${encodeURIComponent(token)}`;
}

/** The outline of a presentation or text document (pptx, odp, odt), read in Go without a renderer. */
export function fetchOutline(id: string): Promise<Outline> {
  return pb.send<Outline>(`/api/items/${encodeURIComponent(id)}/outline`, { method: 'GET' });
}

/** One entry of a zip-based file, for `<img>` or `fetch`. `token` is a blob token for the file's hash. */
export function entryUrl(id: string, entry: string, token: string): string {
  return `/api/items/${encodeURIComponent(id)}/entry?path=${encodeURIComponent(entry)}&t=${encodeURIComponent(token)}`;
}

/** What the extract job read from an audio file's tags; empty while it has not run or the file has none. */
export interface AudioInfo {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  track?: number;
}

export function fetchAudioInfo(id: string): Promise<AudioInfo> {
  return pb.send<AudioInfo>(`/api/items/${encodeURIComponent(id)}/audio-info`, { method: 'GET' });
}
