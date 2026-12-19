/**
 * @file linkedItem.ts
 * @description A file of a linked folder as the item the file viewers expect. Linked files are not items (nothing is stored in Drift), so the viewers get a stand-in whose id carries where the file lives; `useFileSource` reads that id and points the viewer at the linked-folder endpoints instead of the blob store.
 * Used by: the linked-folder view, useFileSource.
 */
import type { LinkedEntry } from '@/api/linkedApi';
import type { Item } from '@/items/types';

const PREFIX = 'linked:';

export interface LinkedRef {
  workspace: string;
  name: string;
  path: string;
}

/** The id of the stand-in item: `linked:<workspace>:<name>:<path>`. A folder name has no colon in the id's first two parts. */
export function linkedItemId(ref: LinkedRef): string {
  return `${PREFIX}${ref.workspace}:${encodeURIComponent(ref.name)}:${ref.path}`;
}

/** Reads a stand-in id, or null for an id of a real item. */
export function parseLinkedId(id: string): LinkedRef | null {
  if (!id.startsWith(PREFIX)) return null;
  const rest = id.slice(PREFIX.length);
  const first = rest.indexOf(':');
  const second = rest.indexOf(':', first + 1);
  if (first < 1 || second < 0) return null;
  return { workspace: rest.slice(0, first), name: decodeURIComponent(rest.slice(first + 1, second)), path: rest.slice(second + 1) };
}

/** The stand-in item for a file entry. Only the fields a viewer reads are meaningful. */
export function linkedFileItem(ref: Omit<LinkedRef, 'path'>, entry: LinkedEntry): Item {
  return {
    id: linkedItemId({ ...ref, path: entry.path }),
    workspace: ref.workspace,
    created: entry.modified,
    updated: entry.modified,
    createdBy: '',
    updatedBy: '',
    lastEditedBy: '',
    type: 'file',
    parent: '',
    name: entry.name,
    path: '',
    order: 0,
    icon: '',
    color: '',
    cover: null,
    tags: null,
    excerpt: '',
    index: '',
    size: entry.size,
    mime: entry.mime,
    currentVersion: entry.modified,
    meta: null,
    takenAt: '',
    thumbHash: '',
    thumbs: null,
    url: '',
    nativeCount: 0,
    lazyCount: 0,
    childCount: 0,
    deleted: '',
    hidden: false,
    system: '',
    dailyNoteDate: '',
    viewSettings: null,
  };
}
