/**
 * @file convert.ts
 * @description Converts between inline assets and drive files without copying bytes: "Save to drive" (an `asset:<sha>` block becomes a file) and "Make inline copy" (a file embed becomes an asset reference to the file's current content).
 *
 * "Save to drive" is one request: the server creates a file item on the same blob. "Make inline copy" is a client action:
 * the editor swaps an `ItemEmbed` of a file for an inline asset block whose `src` is the reference returned here; the
 * server derives `item_assets` from the saved document. The page editor calls both from its block menus.
 * Used by: the page editor's image, PDF and file-embed blocks.
 */
import { toastError, toastSuccess } from '@frameer/components';
import { saveAssetToDrive } from '@/api/itemsApi';
import { listVersions } from '@/api/versionsApi';
import type { Item } from '@/items/types';
import { ASSET_PREFIX } from '@/sync/uploadQueue';

/** The hash an `asset:<sha>` reference names, or null for any other source. */
export function hashOfAssetRef(src: string): string | null {
  return src.startsWith(ASSET_PREFIX) && src.length > ASSET_PREFIX.length ? src.slice(ASSET_PREFIX.length) : null;
}

/** Saves an inline asset as a file in `parent` ('' for the workspace root). Resolves the new file, or null after a toast. */
export async function saveInlineAssetToDrive(src: string, input: { workspace: string; parent: string; name: string }): Promise<Item | null> {
  const sha = hashOfAssetRef(src);
  if (!sha) {
    toastError('This block is not an inline asset');
    return null;
  }
  try {
    const file = await saveAssetToDrive(sha, input);
    toastSuccess(`Saved ${file.name} to the drive`);
    return file;
  } catch {
    toastError('Could not save the file to the drive');
    return null;
  }
}

/** The asset reference for a file's current content ("Make inline copy"), or null after a toast. */
export async function inlineReferenceOfFile(fileId: string): Promise<string | null> {
  try {
    const current = (await listVersions(fileId)).find((version) => version.current);
    if (current?.sha) return `${ASSET_PREFIX}${current.sha}`;
  } catch {
    // reported below
  }
  toastError('Could not make an inline copy of the file');
  return null;
}
