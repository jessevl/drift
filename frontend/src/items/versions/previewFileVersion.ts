/**
 * @file previewFileVersion.ts
 * @description Shows one version of an uploaded file in Quick Look: a copy of the item whose current version is that one, with its content taught to the viewers.
 * Used by: the file Versions list and the Info panel's compact Versions card.
 */
import type { FileVersion } from '@/api/versionsApi';
import { seedFileContent } from '@/items/preview/useFileSource';
import { itemAsOf } from '@/items/quicklook/versionScrub';
import type { Item } from '@/items/types';
import { useQuickLookStore } from '@/stores/quickLookStore';

export function previewFileVersion(item: Item, version: FileVersion): void {
  const asOf = itemAsOf(item, version);
  seedFileContent(asOf, { sha: version.sha, mime: asOf.mime, size: version.size, name: item.name, version: version.id, thumbs: {} });
  useQuickLookStore.getState().openFor([asOf], asOf.id);
}
