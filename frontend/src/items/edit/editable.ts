/**
 * @file editable.ts
 * @description Which editor a file gets in the file view: text or code in CodeMirror, JPEG/PNG/WebP in the image editor, or none.
 * Used by: the file view, EditorHost.
 */
import { isEditableImage } from '@/api/imageEditApi';
import { viewerIdFor } from '../preview/viewerIds';
import type { Item } from '../types';

export type EditorKind = 'text' | 'image';

/** Files above this size open read-only: the text editor holds the whole text. */
export const EDIT_LIMIT_BYTES = 2 * 1024 * 1024;

/** The editor a file opens in, or null when it is only viewed (too large, or a format nothing edits). */
export function editorKindOf(item: Pick<Item, 'name' | 'mime' | 'size'>): EditorKind | null {
  const viewer = viewerIdFor({ name: item.name, mime: item.mime });
  if ((viewer === 'text' || viewer === 'markdown') && item.size <= EDIT_LIMIT_BYTES) return 'text';
  if (viewer === 'image' && isEditableImage(item.mime)) return 'image';
  return null;
}
