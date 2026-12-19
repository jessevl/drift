/**
 * @file viewerItem.ts
 * @description Builds the item the preview viewers take from what the public endpoint tells about a shared item.
 * Used by: PublicFileViewer.
 */
import type { Item } from '@/items/types';
import type { PublicItem } from './publicApi';

/** The item shape the viewers take, filled from what the public endpoint tells. */
export function toViewerItem(p: PublicItem): Item {
  return {
    id: p.id, workspace: '', created: p.created, updated: p.updated, createdBy: '', updatedBy: '', lastEditedBy: '', type: p.type, parent: p.parent, name: p.name, path: '', order: 0,
    icon: p.icon, color: p.color, cover: null, tags: null, excerpt: '', index: p.index, size: p.size, mime: p.mime, currentVersion: p.currentVersion, meta: null,
    takenAt: p.takenAt, thumbHash: p.thumbHash, thumbs: p.thumbs, url: '', nativeCount: p.nativeCount, lazyCount: p.lazyCount, childCount: 0, deleted: '', hidden: false, system: '',
    dailyNoteDate: '', viewSettings: null,
  };
}
