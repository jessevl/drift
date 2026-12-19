/**
 * @file useFileSource.ts
 * @description Where a viewer reads a file from: the current version's hash (one small call per version, cached for the session) plus a blob token, as ready-made URLs for the bytes, the server's image variants and a forced download.
 * Used by: every viewer, Quick Look (to preload neighbours) and the file view.
 */
import { useEffect, useState } from 'react';
import { fetchFileContent, type FileContent } from '@/api/previewApi';
import type { Item } from '@/items/types';
import { parseLinkedId } from '@/items/linked/linkedItem';
import { linkedSource } from '@/items/linked/linkedSource';
import { offlineContentOf } from '@/offline/offlineContent';
import { useLinkedToken } from '@/stores/linkedStore';
import { useSyncStore } from '@/stores/syncStore';
import { useBlobToken } from '@/stores/thumbTokenStore';

/** A version's content never changes, so its hash is looked up once; a failed lookup is forgotten so the next try asks again. */
const contents = new Map<string, Promise<FileContent>>();

type FileLike = Pick<Item, 'id' | 'currentVersion'>;

/** The hash, type and size of a file's current version. */
export function loadFileContent(file: FileLike): Promise<FileContent> {
  const key = `${file.id}:${file.currentVersion}`;
  let pending = contents.get(key);
  if (!pending) {
    // Offline (or the server down) a file kept for offline use is read from the device's index.
    pending = fetchFileContent(file.id).catch((error: unknown) => offlineContentOf(file.id).then((content) => content ?? Promise.reject(error)));
    contents.set(key, pending);
    pending.then(
      // Thumbnails are made after the upload: until they exist the lookup is repeated, so a preview opened early still finds them later.
      (content) => Object.keys(content.thumbs).length === 0 && setTimeout(() => contents.delete(key), 3000),
      () => contents.delete(key),
    );
  }
  return pending;
}

/**
 * Teaches the cache the content of a specific version, so a viewer can show an old version: the caller passes a copy of
 * the item whose `currentVersion` is that version's id. Used by the Versions tab's Preview.
 */
export function seedFileContent(file: FileLike, content: FileContent): void {
  contents.set(`${file.id}:${file.currentVersion}`, Promise.resolve(content));
}

/** A file's content with the URLs to read it. */
export interface FileSource extends FileContent {
  /** The bytes, shown inline by the browser where it can (Range requests work: video seeks, text loads in parts). */
  url: string;
  /** The bytes as a download. */
  downloadUrl: string;
  /** The WebP variant the server made (`s` 256 px, `m` 768 px, `l` 1600 px), or null while there is none. */
  variantUrl: (size: 's' | 'm' | 'l') => string | null;
  /** The token, for endpoints that take it themselves (comic pages). */
  token: string;
}

function blobUrl(sha: string, token: string, name: string, extra = ''): string {
  return `/api/blobs/${sha}?t=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}${extra}`;
}

export function buildSource(content: FileContent, token: string, listed: Item['thumbs']): FileSource {
  // The lookup knows the variants as of now; the listed row may know them from its own fetch.
  const thumbs = Object.keys(content.thumbs).length > 0 ? content.thumbs : listed;
  return {
    ...content,
    token,
    url: blobUrl(content.sha, token, content.name),
    downloadUrl: blobUrl(content.sha, token, content.name, '&download=1'),
    variantUrl: (size) => (thumbs?.[size] ? blobUrl(content.sha, token, content.name, `&v=${size}`) : null),
  };
}

export type SourceState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; source: FileSource };

/** Resolves the source of a file; `loading` until the hash and the token are there. */
export function useFileSource(file: FileLike & Pick<Item, 'thumbs'> & Partial<Pick<Item, 'name' | 'mime' | 'size'>>): SourceState {
  // A file of a linked folder is read from the server's disk through the linked endpoints, not from the blob store.
  const linked = parseLinkedId(file.id);
  const linkedToken = useLinkedToken(linked?.workspace ?? null, linked?.name ?? null);
  const [loaded, setLoaded] = useState<{ key: string; content: FileContent | 'error' } | null>(null);
  const key = `${file.id}:${file.currentVersion}`;

  useEffect(() => {
    if (linked) return undefined;
    let live = true;
    loadFileContent({ id: file.id, currentVersion: file.currentVersion }).then(
      (content) => live && setLoaded({ key, content }),
      () => live && setLoaded({ key, content: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [file.id, file.currentVersion, key, linked]);

  const content = loaded?.key === key ? loaded.content : null;
  const sha = content && content !== 'error' ? content.sha : null;
  // Only a fresh token: a video or audio element that gets a 401 shows "Can't play" and does not try again.
  const token = useBlobToken(sha);

  // No token can be fetched offline; the service worker answers a blob request from the offline bucket by its hash alone.
  const offline = useSyncStore((s) => !s.isOnline);
  if (linked) {
    if (!linkedToken) return { status: 'loading' };
    return { status: 'ready', source: linkedSource(linked, linkedToken, { name: file.name ?? '', mime: file.mime ?? '', size: file.size ?? 0, currentVersion: file.currentVersion }) };
  }
  if (content === 'error') return { status: 'error' };
  if (!content || (!token && !offline)) return { status: 'loading' };
  return { status: 'ready', source: buildSource(content, token ?? '', file.thumbs) };
}
