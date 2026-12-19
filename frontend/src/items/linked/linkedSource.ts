/**
 * @file linkedSource.ts
 * @description The file source of a linked file: the same shape the viewers read for a stored file, with URLs on the linked-folder endpoints (bytes, download, thumbnails) instead of the blob store's.
 * Used by: useFileSource.
 */
import { linkedFileUrl, linkedThumbUrl } from '@/api/linkedApi';
import type { FileSource } from '@/items/preview/useFileSource';
import type { Item } from '@/items/types';
import type { LinkedRef } from './linkedItem';

export function linkedSource(ref: LinkedRef, token: string, item: Pick<Item, 'name' | 'mime' | 'size' | 'currentVersion'>): FileSource {
  return {
    // A linked file has no hash: nothing here is content-addressed, and nothing in a viewer may treat the empty one as an id.
    sha: '',
    mime: item.mime,
    size: item.size,
    name: item.name,
    version: item.currentVersion,
    thumbs: {},
    token,
    url: linkedFileUrl(ref.workspace, ref.name, ref.path, token),
    downloadUrl: linkedFileUrl(ref.workspace, ref.name, ref.path, token, true),
    variantUrl: (size) => linkedThumbUrl(ref.workspace, ref.name, ref.path, token, size),
  };
}
